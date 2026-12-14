import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { UserPlus, ArrowRight, Search } from "lucide-react";
import { api, type Player } from "./api";
type Friend = {
  name: string;
  rating: number;
  avatar?: string;
  state?: string;
  invite?: string;
  status: string;
};
export type Social = { list: Friend[]; active?: { code?: string; ranked: boolean } };
export const useFriends = (user?: Player | null) =>
  useQuery({
    queryKey: ["friends", user?.name],
    queryFn: () => api<Social>("social"),
    enabled: !!user,
    refetchInterval: 8000,
  });
export function Friends({
  user,
  preview = false,
  alerts = false,
}: {
  user?: Player | null;
  preview?: boolean;
  alerts?: boolean;
}) {
  const [term, search] = useState("");
  const social = useFriends(user),
    client = useQueryClient();
  const list = social.data?.list || [];
  const people = useQuery({
    queryKey: ["people", term],
    queryFn: () => api<Player[]>("players?name=" + encodeURIComponent(term)),
    enabled: !!term,
  });
  const mutation = useMutation({
    mutationFn: (data: { action: string; name: string }) => api("friend", data),
    onSuccess: async () => {
      search("");
      await client.invalidateQueries({ queryKey: ["friends"] });
    },
  });
  const filtered = list
    .filter((f) => (alerts ? f.invite || f.status === "received" : !preview || f.status === "friends"))
    .sort((a, b) => Number(b.state === "Online") - Number(a.state === "Online"));
  function act(name: string, action: string, text: string) {
    return (
      <button
        className={action === "block" ? "danger" : action === "remove" ? "muted" : "textLink"}
        disabled={mutation.isPending}
        onClick={() => {
          if (!["Block", "Remove"].includes(text) || confirm(text + " " + name + "?"))
            mutation.mutate({ name, action });
        }}
      >
        {text}
      </button>
    );
  }
  return (
    <section className="friends">
      <div className="heading">
        <h2>{alerts ? "Notifications" : preview ? "Friends" : "Your friends"}</h2>
        {preview && (
          <Link to="/friends">
            <UserPlus size={17} />
            Add friend
          </Link>
        )}
      </div>
      {!user ? (
        <a className="textLink" href="/?hub=login">
          Sign in to challenge friends
        </a>
      ) : (
        <>
          {!preview && !alerts && (
            <>
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  search(String(new FormData(e.currentTarget).get("q")).trim());
                }}
              >
                <input
                  aria-label="Player name"
                  name="q"
                  placeholder="Search by player name"
                  required
                  maxLength={20}
                />
                <button className="secondary">
                  <Search size={18} />
                  Search
                </button>
              </form>
              {term && people.data?.length === 0 && <p>No matching players.</p>}
              {term &&
                people.data?.map((p) => (
                  <div className="row" key={p.name}>
                    <Link to={"/profile/" + p.name}>
                      {p.name} · {p.rating}
                    </Link>
                    {!list.some((f) => f.name === p.name) && act(p.name, "request", "Add friend")}
                  </div>
                ))}
            </>
          )}
          {mutation.isError && <p role="alert">{mutation.error.message}</p>}
          {social.isError || people.isError ? (
            <p role="alert">Unable to update friends. Try again.</p>
          ) : social.isPending ? (
            <p>Loading friends…</p>
          ) : !filtered.length ? (
            <p>
              {alerts
                ? "No pending requests or invitations."
                : preview
                  ? "Add a player to see when they’re online and invite them to a game."
                  : "Search for a player to send your first request."}
            </p>
          ) : null}
          {filtered.slice(0, preview ? 4 : undefined).map((f) => (
            <div className="person" key={f.name}>
              <Link to={"/profile/" + f.name}>
                <span className={"avatar " + (f.avatar || "")} />
                <span>
                  {f.name}
                  <small className={f.state === "Online" ? "Win" : ""}>
                    {f.state ||
                      (
                        { received: "Friend request", sent: "Request sent", blocked: "Blocked" } as Record<
                          string,
                          string
                        >
                      )[f.status]}
                  </small>
                </span>
              </Link>
              <div className="flex gap-3 flex-wrap">
                {f.invite ? (
                  <>
                    <a className="textLink" href={"/?room=" + f.invite}>
                      Join game
                    </a>
                    {act(f.name, "decline", "Decline")}
                  </>
                ) : f.status === "received" ? (
                  act(f.name, "accept", "Accept")
                ) : (
                  f.status === "friends" &&
                  f.state !== "In game" && (
                    <a
                      className="textLink"
                      href="/?mode=online"
                      onClick={() => sessionStorage.setItem("challenge", f.name)}
                    >
                      Invite
                    </a>
                  )
                )}
                {!preview && !alerts && (
                  <>
                    {act(
                      f.name,
                      "remove",
                      f.status === "blocked"
                        ? "Unblock"
                        : f.status === "sent"
                          ? "Cancel"
                          : f.status === "received"
                            ? "Decline"
                            : "Remove",
                    )}
                    {f.status !== "blocked" && act(f.name, "block", "Block")}
                  </>
                )}
              </div>
            </div>
          ))}
          {preview && filtered.length > 4 && (
            <Link className="textLink" to="/friends">
              All friends <ArrowRight size={16} />
            </Link>
          )}
        </>
      )}
    </section>
  );
}
