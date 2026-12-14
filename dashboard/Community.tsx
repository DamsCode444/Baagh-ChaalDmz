import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, percent, tier, type Summary, type Player } from "./api";
type Cup = {
  id: string;
  title: string;
  winner?: string;
  players: { id: string; name: string }[];
  rounds: { ids: string[]; winner?: string; code: string }[][];
};
type Live = { live: { code: string; players: string[]; mine: boolean }[]; cups: Cup[] };
export function Community({ user, summary: s }: { user?: Player | null; summary?: Summary }) {
  const path = useLocation().pathname.replace(/\/$/, "");
  const name = path.split("/")[2],
    client = useQueryClient();
  const leaders = useQuery({
    queryKey: ["leaders"],
    queryFn: () => api<Player[]>("leaders"),
    enabled: path === "/leaderboard",
  });
  const profile = useQuery({
    queryKey: ["profile", name],
    queryFn: () => api<Player>("player/" + name),
    enabled: !!name && !!user,
  });
  const live = useQuery({
    queryKey: ["live", user?.name],
    queryFn: () => api<Live>("hub?live=1"),
    enabled: !!user && ["/tournaments", "/watch"].includes(path),
    refetchInterval: 7000,
  });
  const update = useMutation({
    mutationFn: ({ route, body }: { route: string; body: object }) => api(route, body),
    onSuccess: () => client.invalidateQueries(),
  });
  const [sound, toggle] = useState(localStorage.getItem("sound") === "on");
  const send = (route: string, body: object) => update.mutate({ route, body });
  const player = profile.data;
  const error = leaders.error || profile.error || live.error || update.error;
  const mine = player?.name === user?.name;
  return (
    <section className="community">
      {error && <p role="alert">{error.message}</p>}
      {(leaders.isLoading || profile.isLoading || live.isLoading) && <p role="status">Loading…</p>}
      {path === "/leaderboard" ? (
        <>
          <h2>Top players</h2>
          {leaders.data?.length === 0 && <p>No players yet.</p>}
          {leaders.data?.map((p, i) => (
            <div className="lineup" key={p.name}>
              <b>{i + 1}</b>
              <Link to={"/profile/" + p.name}>{p.name}</Link>
              <span>{p.games} games</span>
              <strong>{p.rating} Elo</strong>
            </div>
          ))}
        </>
      ) : !user ? (
        <a href="/?hub=login" className="primary">
          Sign in or register
        </a>
      ) : (
        <>
          {path === "/settings" && (
            <>
              <h2>Your settings</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  send("profile", { bio: new FormData(e.currentTarget).get("bio") });
                }}
              >
                <label>
                  Public bio
                  <input defaultValue={user.bio} name="bio" maxLength={160} />
                </label>
                <button className="primary">Save bio</button>
              </form>
              {update.isSuccess && update.variables.route === "profile" && <p role="status">Bio saved.</p>}
              <div className="row">
                <span>Game sound on this device</span>
                <button
                  aria-pressed={sound}
                  className="secondary"
                  onClick={() => {
                    localStorage.setItem("sound", sound ? "off" : "on");
                    toggle(!sound);
                  }}
                >
                  {sound ? "Sound on" : "Sound off"}
                </button>
              </div>
              <p>
                Earn 20 XP per ranked game, plus 10 for a win. Each 100 XP adds a level. Epic styles unlock at
                five rated games.
              </p>
              <Link className="textLink" to="/collection">
                Edit avatar and equipment
              </Link>
              <h2>Report a player</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  send("report", Object.fromEntries(new FormData(e.currentTarget)));
                }}
              >
                <label>
                  Player name
                  <input name="name" required />
                </label>
                <label>
                  What happened?
                  <input name="reason" required minLength={10} maxLength={500} />
                </label>
                <button className="secondary">Send report</button>
              </form>
              {update.isSuccess && update.variables.route === "report" && (
                <p role="status">Report submitted.</p>
              )}
              {user.admin && (
                <a className="textLink" href="/?hub=login">
                  Review reports in Player hub
                </a>
              )}
            </>
          )}
          {player && (
            <>
              <h2>{player.name}</h2>
              <p>
                {tier(player.rating)} · {player.rating} Elo · {player.games} ranked matches
              </p>
              <p>{player.bio}</p>
              {mine && s ? (
                <>
                  <div className="row">
                    Tiger win rate <b>{percent(s.tigerWins, s.tigers)}</b>
                  </div>
                  <div className="row">
                    Goat win rate <b>{percent(s.goatWins, s.goats)}</b>
                  </div>
                  <div className="row">
                    Moves per match <b>{s.games ? (s.moves / s.games).toFixed(1) : "—"}</b>
                  </div>
                  <div className="row">
                    Successful traps <b>{s.traps}</b>
                  </div>
                  <div className="row">
                    Best win streak <b>{s.best}</b>
                  </div>
                  <Link className="textLink" to="/settings">
                    Edit profile
                  </Link>
                </>
              ) : (
                <Link className="textLink" to="/friends">
                  Manage friends
                </Link>
              )}
            </>
          )}
          {path === "/watch" && (
            <>
              <h2>Live ranked games</h2>
              {live.data?.live.length === 0 && <p>No ranked games are live right now.</p>}
              {live.data?.live.map((m) => (
                <div key={m.code} className="row">
                  <span>{m.players.join(" vs ")}</span>
                  <a className="secondary" href={(m.mine ? "/?seat=" : "/?watch=") + m.code}>
                    {m.mine ? "Play" : "Watch"}
                  </a>
                </div>
              ))}
            </>
          )}
          {path === "/tournaments" && (
            <>
              <h2>Knockout tournaments</h2>
              <p>2, 4 or 8 players · 10 minutes per side · Ranked</p>
              {user.admin && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    send("cup", { action: "create", title: new FormData(e.currentTarget).get("title") });
                  }}
                >
                  <label>
                    Tournament name
                    <input name="title" required minLength={3} maxLength={60} />
                  </label>
                  <button className="primary" disabled={update.isPending}>
                    Create tournament
                  </button>
                </form>
              )}
              {live.data?.cups.length === 0 && <p>There are no tournaments yet.</p>}
              {live.data?.cups.map((c) => {
                const who = (id: string) => c.players.find((p) => p.id === id)?.name;
                const joined = c.players.some((p) => p.id === user.id);
                return (
                  <article key={c.id}>
                    <div className="row">
                      <h3>{c.title}</h3>
                      {c.winner ? "Winner · " + who(c.winner) : c.players.length + " players"}
                    </div>
                    {!c.rounds.length && (
                      <div className="row">
                        <button
                          disabled={update.isPending}
                          className="secondary"
                          onClick={() => send("cup", { action: joined ? "withdraw" : "join", id: c.id })}
                        >
                          {joined ? "Withdraw" : "Join"}
                        </button>
                        {user.admin && (
                          <button
                            className="primary"
                            disabled={update.isPending}
                            onClick={() => send("cup", { action: "start", id: c.id })}
                          >
                            Start
                          </button>
                        )}
                      </div>
                    )}
                    {c.rounds.map((r, i) => (
                      <div key={i}>
                        <h3>Round {i + 1}</h3>
                        {r.map((m) => {
                          const game = live.data?.live.find((g) => g.code === m.code);
                          return (
                            <div className="row" key={m.code}>
                              <span>{m.ids.map(who).join(" vs ")}</span>
                              {m.winner
                                ? "Winner · " + who(m.winner)
                                : game && (
                                    <a
                                      className="textLink"
                                      href={(game.mine ? "/?seat=" : "/?watch=") + m.code}
                                    >
                                      {game.mine ? "Play" : "Watch"}
                                    </a>
                                  )}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </article>
                );
              })}
            </>
          )}
        </>
      )}
    </section>
  );
}
