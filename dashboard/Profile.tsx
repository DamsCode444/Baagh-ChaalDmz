import { Users, Cpu, Play, ArrowUpRight, Shield } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { type Player, type Summary, tier, percent } from "./api";
export function Profile({ user, summary: s }: { user?: Player | null; summary?: Summary }) {
  const reduced = useReducedMotion();
  const xp = s?.xp || 0;
  return (
    <section className="hero" aria-label="Player profile">
      <div className="identity">
        <span className={"avatar " + (s?.gear.avatar || "") + " " + (s?.gear.frame || "")} />
        <div>
          <h2 className={(user?.name.length || 0) > 12 ? "longName" : ""}>{user?.name || "Guest player"}</h2>
          <div className="rating">
            <Shield size={19} />
            {user ? tier(user.rating) : "Unranked"}
            <i />
            {user ? user.rating + " Elo" : "Local play"}
          </div>
        </div>
      </div>
      {user ? (
        <div className="progress">
          <div className="flex justify-between mb-2">
            <b>Level {s ? 1 + Math.floor(xp / 100) : "—"}</b>
            <span>{s ? xp % 100 : "—"} / 100 XP</span>
          </div>
          <div
            className="meter"
            role="progressbar"
            aria-label="Level progress"
            aria-valuenow={xp % 100}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <motion.div
              initial={false}
              animate={{ scaleX: (xp % 100) / 100 }}
              transition={{ duration: reduced ? 0 : 0.28, ease: [0.23, 1, 0.32, 1] }}
            />
          </div>
        </div>
      ) : (
        <a href="/?hub=login" className="signin">
          Sign in to track your progress <ArrowUpRight size={18} />
        </a>
      )}
      {user ? (
        <dl className="figures">
          {Object.entries({
            Matches: s?.games ?? "—",
            "Win rate": percent(s?.wins, s?.games),
            "Avg. captures": s?.tigers ? s.average.toFixed(1) : "—",
            Played: s?.timed
              ? s.duration < 60000
                ? "<1m"
                : s.duration < 3600000
                  ? Math.floor(s.duration / 60000) + "m"
                  : (s.duration / 3600000).toFixed(1) + "h"
              : "—",
          }).map(([key, value]) => (
            <div
              key={key}
              title={
                key === "Avg. captures"
                  ? "Average captures per tiger match"
                  : key === "Played"
                    ? "Total duration of games with time recorded"
                    : key
              }
            >
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="intro">
          Four tigers hunt. Twenty goats set the trap.
          <br />
          Choose your side and learn the board.
        </p>
      )}
    </section>
  );
}
export function Actions({
  user,
  active,
}: {
  user?: Player | null;
  active?: { code?: string; ranked: boolean };
}) {
  return (
    <div className="actions">
      {active && !active.ranked ? (
        <p className="privateGame" role="status">
          Return to your original tab to play the private game.
        </p>
      ) : (
        <motion.a
          whileTap={{ scale: 0.97 }}
          transition={{ duration: 0.12, ease: [0.23, 1, 0.32, 1] }}
          className="primary"
          onClick={() => {
            if (user && !active) sessionStorage.setItem("find-ranked", "1");
          }}
          href={active ? "/?seat=" + active.code : user ? "/?hub=ranked" : "/?hub=login"}
        >
          <Play size={19} fill="currentColor" />
          {active ? "Resume game" : user ? "Play ranked" : "Sign in to play ranked"}
        </motion.a>
      )}
      <a href="/?mode=online" className="secondary">
        <Users size={20} />
        Challenge<span> a friend</span>
      </a>
      <a href="/" className="secondary">
        <Cpu size={20} />
        vs Computer
      </a>
    </div>
  );
}
