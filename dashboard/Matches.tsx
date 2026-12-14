import { useState } from "react";
import { useLocation, Link } from "react-router-dom";
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api, type Player } from "./api";
type Move = { from: number | null; to: number; over: number | null };
type Position = { board: (string | null)[]; captured: number };
declare const Rules: { newGame(): Position; play: (state: Position, m: Move) => void; adj: number[][] };
type Match = {
  game: string;
  ended: number;
  outcome: string;
  side: string;
  opponent: string;
  delta: number | null;
  data: { actions: Move[]; reason: string; duration?: number };
};
const time = (ms?: number) =>
  ms == null ? "—" : Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0");
function Replay({ match: m, full }: { match: Match; full: boolean }) {
  const [ply, step] = useState(full ? 0 : m.data.actions.length);
  const game = Rules.newGame();
  for (const move of m.data.actions.slice(0, ply)) Rules.play(game, move);
  const at = (p: number) => ({ x: 12 + (p % 5) * 24, y: 12 + Math.floor(p / 5) * 24 });
  return (
    <div className={"replay " + (full ? "full" : "")}>
      <svg
        viewBox="0 0 120 120"
        role="img"
        aria-label={"Position after " + ply + " moves. " + game.captured + " goats captured."}
      >
        {Rules.adj.map((neighbors, i) =>
          neighbors
            .filter((j) => i < j)
            .map((j) => (
              <line
                key={i + "-" + j}
                x1={at(i).x}
                y1={at(i).y}
                x2={at(j).x}
                y2={at(j).y}
                stroke="#78552d"
                strokeWidth=".65"
              />
            )),
        )}
        {game.board.map((piece, i) => (
          <circle
            key={i}
            cx={at(i).x}
            cy={at(i).y}
            r={piece ? 8 : 1.4}
            fill={piece === "goat" ? "#fffbeb" : "#142422"}
            stroke={m.data.actions[ply - 1]?.to === i ? "#b94318" : "#5c3619"}
          />
        ))}
      </svg>
      <div>
        <h3>
          {m.outcome} · {m.data.reason}
        </h3>
        <p>
          {m.side} against {m.opponent} · {m.data.actions.length} moves
        </p>
        <p>
          {new Date(m.ended).toLocaleDateString()} · {time(m.data.duration)}
        </p>
        <p>Dark tigers · Ivory goats · {game.captured} captured</p>
        {full ? (
          <>
            <div className="row">
              <button
                className="icon"
                aria-label="Previous move"
                disabled={!ply}
                onClick={() => step(ply - 1)}
              >
                <ChevronLeft />
              </button>
              <span aria-live="polite">
                Move {ply} / {m.data.actions.length}
              </span>
              <button
                className="icon"
                aria-label="Next move"
                disabled={ply === m.data.actions.length}
                onClick={() => step(ply + 1)}
              >
                <ChevronRight />
              </button>
            </div>
            <input
              aria-label="Move"
              type="range"
              min="0"
              max={m.data.actions.length}
              value={ply}
              onChange={(e) => step(+e.target.value)}
            />
          </>
        ) : (
          <Link className="textLink" to={"/replay/" + m.game}>
            Replay match <ArrowRight size={16} />
          </Link>
        )}
      </div>
    </div>
  );
}
export function Matches({ preview, user }: { preview?: boolean; user?: Player | null }) {
  const game = useLocation().pathname.split("/")[2] || "";
  const [open, expand] = useState(""),
    [offset, page] = useState(0);
  const result = useQuery({
    queryKey: ["matches", user?.name, game, offset],
    queryFn: () =>
      api<{ more: boolean; rows: Match[] }>("matches?game=" + encodeURIComponent(game) + "&offset=" + offset),
    enabled: !!user,
  });
  const data = result.data;
  return (
    <section className="matches">
      <div className="heading">
        <h2>{game ? "Match replay" : "Recent matches"}</h2>
        {(preview || game) && (
          <Link to="/history">
            {game ? "Back to history" : "View all"} <ArrowRight size={16} />
          </Link>
        )}
      </div>
      {!user ? (
        <a className="textLink" href="/?hub=login">
          Sign in to see your match history
        </a>
      ) : result.isError ? (
        <button onClick={() => result.refetch()}>Couldn’t load matches. Retry</button>
      ) : !data ? (
        <p>Loading matches…</p>
      ) : !data.rows.length ? (
        <p>{game ? "This replay is unavailable." : "Finish your first match to review it here."}</p>
      ) : game ? (
        <Replay full match={data.rows[0]} />
      ) : (
        <>
          <div className="match labels">
            <span>Result</span>
            <span>Opponent</span>
            <span>Side</span>
            <span>Time</span>
            <span>Elo</span>
            <span>Date</span>
          </div>
          {data.rows.slice(0, preview ? 4 : 20).map((m) => (
            <div className="entry" key={m.game}>
              <button
                className="match"
                aria-expanded={open === m.game}
                onClick={() => expand(open === m.game ? "" : m.game)}
              >
                <strong className={m.outcome}>{m.outcome}</strong>
                <span>{m.opponent}</span>
                <span>{m.side}</span>
                <span>{time(m.data.duration)}</span>
                <span className={m.delta && m.delta > 0 ? "Win" : ""}>
                  {m.delta === null ? "Private" : (m.delta > 0 ? "+" : "") + m.delta}
                </span>
                <span>
                  {new Date(m.ended).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                </span>
                <ChevronDown size={16} />
              </button>
              {open === m.game && <Replay match={m} full={false} />}
            </div>
          ))}
          {!preview && (offset > 0 || data.more) && (
            <div className="row">
              <button disabled={!offset} onClick={() => page(offset - 20)}>
                Newer
              </button>
              <button disabled={!data.more} onClick={() => page(offset + 20)}>
                Older
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
