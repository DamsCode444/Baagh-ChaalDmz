const crypto = require("node:crypto");
const { ALPHABET, makePlayer } = require("./rooms.cjs");
const Rules = require("../js/rules.js");

// One logical matchmaker per game service. Browser polls renew a short queue lease.
async function competition(app, service, { one, run }, options) {
  const queue = new Map(),
    db = service.store.client;
  const active = (id) =>
    [...service.rooms.values()].find(
      (r) => r.clock && r.status === "active" && r.players.some((p) => p.user === id),
    );
  const cups = async () =>
    (await run("SELECT data FROM bc_cups ORDER BY rowid DESC")).rows.map((r) => JSON.parse(r.data));
  function contenders(all) {
    const playing = all.filter((c) => c.rounds.length && !c.winner);
    return new Set(playing.flatMap((c) => c.rounds.at(-1).flatMap((m) => (m.winner ? [m.winner] : m.ids))));
  }
  const locked = (work) => service.exclusive("_competition", work);
  async function game(ids, cup = null) {
    if (service.rooms.size >= 1000) throw Error("Game capacity reached");
    const now = service.now(),
      time = options.clockMs || 600000;
    const players = [];
    for (const id of ids) {
      const user = await one("SELECT id,name,rating FROM bc_users WHERE id=?", id);
      const { player } = makePlayer(players.length ? "tiger" : "goat", user.name, null);
      players.push({ ...player, user: id, rating: user.rating, connected: false });
    }
    return {
      code: Array.from({ length: 8 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join(""),
      gameId: crypto.randomUUID(),
      cup,
      players,
      actions: [],
      game: Rules.newGame(),
      rematchVotes: [],
      clock: { goat: time, tiger: time, since: now },
      status: "active",
      version: 0,
      moveNumber: 0,
      startedAt: now,
      finishedAt: null,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + Math.max(service.ttlMs, time + 1),
    };
  }
  async function save(cup, rooms = []) {
    const statements = rooms.map((r) => ({
      sql: "INSERT INTO baagh_chaal_rooms(code,version,expires_at,data) VALUES(?,0,?,?)",
      args: [r.code, r.expiresAt, JSON.stringify(r)],
    }));
    if (cup)
      statements.push({
        sql: "INSERT INTO bc_cups VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
        args: [cup.id, JSON.stringify(cup)],
      });
    await db.batch(statements, "write");
    for (const r of rooms) {
      service.cache(r);
      for (const p of r.players) queue.delete(p.user);
    }
  }
  async function nextRound(cup, ids) {
    const rooms = [];
    for (let i = 0; i < ids.length; i += 2) rooms.push(await game(ids.slice(i, i + 2), cup.id));
    cup.rounds.push(rooms.map((r) => ({ game: r.gameId, code: r.code, ids: r.players.map((p) => p.user) })));
    await save(cup, rooms);
  }
  let running = (await cups()).some((c) => c.rounds.length && !c.winner);
  service.advance = () =>
    !running
      ? null
      : locked(async () => {
          const pending = (await cups()).filter((c) => c.rounds.length && !c.winner);
          running = !!pending.length;
          for (const cup of pending) {
            const round = cup.rounds.at(-1);
            let changed = false;
            const replays = [];
            for (const m of round) {
              if (m.winner || service.rooms.get(m.code)?.status === "active") continue;
              const row = await one("SELECT result FROM bc_history WHERE game=?", m.game);
              if (!row) continue;
              changed = true;
              if (row.result === "Draw") {
                m.ids.reverse();
                const replay = await game(m.ids, cup.id);
                m.code = replay.code;
                m.game = replay.gameId;
                replays.push(replay);
              } else m.winner = m.ids[row.result === "Goats" ? 0 : 1];
            }
            if (!changed) continue;
            if (round.every((m) => m.winner)) {
              if (round.length > 1) {
                await nextRound(
                  cup,
                  round.map((m) => m.winner),
                );
                continue;
              }
              cup.winner = round[0].winner;
            }
            await save(cup, replays);
          }
        });
  app.get("/api/hub", async (req, res) => {
    const id = req.user.id,
      room = active(id);
    const live = [...service.rooms.values()]
      .filter((r) => r.clock && r.status === "active")
      .map((r) => ({
        code: r.code,
        players: r.players.map((p) => p.name),
        mine: r.players.some((p) => p.user === id),
      }));
    const history =
      req.query.live === "1"
        ? undefined
        : (
            await run(
              "SELECT game,result,ended,data FROM bc_history WHERE goat=? OR tiger=? ORDER BY ended DESC LIMIT 20",
              id,
              id,
            )
          ).rows.map((r) => ({ ...r, data: JSON.parse(r.data) }));
    res.json({ active: room?.code, live, cups: await cups(), history, waiting: queue.get(id) > Date.now() });
  });
  app.post("/api/queue", async (req, res) =>
    locked(async () => {
      const id = req.user.id,
        now = Date.now();
      for (const [uid, until] of queue) if (until <= now) queue.delete(uid);
      if (typeof req.body.join !== "boolean")
        return res.status(400).json({ error: "Choose join or cancel." });
      if (!req.body.join) {
        queue.delete(id);
        return res.json({ ok: true });
      }
      const existing = active(id);
      if (existing) return res.json({ code: existing.code });
      if (running && contenders(await cups()).has(id))
        return res.status(409).json({ error: "Finish your tournament before joining another match." });
      const opponent = [...queue.keys()].find((uid) => uid !== id && !active(uid));
      if (opponent && (await one("SELECT id FROM bc_users WHERE id=? AND banned<=?", opponent, now))) {
        const room = await game(crypto.randomInt(2) ? [id, opponent] : [opponent, id]);
        await save(null, [room]);
        return res.json({ code: room.code });
      }
      if (opponent) queue.delete(opponent);
      queue.set(id, now + 15000);
      res.json({ waiting: true });
    }),
  );
  app.post("/api/cup", async (req, res) =>
    locked(async () => {
      const { id, action, title } = req.body,
        user = req.user;
      const error = (message) => res.status(400).json({ error: message });
      if (
        action === "create" &&
        user.admin &&
        typeof title === "string" &&
        title.trim().length >= 3 &&
        title.length <= 60
      ) {
        await save({ id: crypto.randomUUID(), title, players: [], rounds: [] });
      } else {
        const all = await cups(),
          cup = all.find((c) => c.id === id);
        if (!cup || cup.rounds.length) return error("Registration closed.");
        if (action === "join" && cup.players.length < 8) {
          if (!cup.players.some((p) => p.id === user.id)) cup.players.push({ id: user.id, name: user.name });
          await save(cup);
        } else if (action === "withdraw") {
          cup.players = cup.players.filter((p) => p.id !== user.id);
          await save(cup);
        } else if (action === "start" && user.admin && [2, 4, 8].includes(cup.players.length)) {
          const ids = cup.players.map((p) => p.id);
          const reserved = contenders(all);
          if (ids.some((id) => active(id) || reserved.has(id)))
            return error("Wait for current matches and tournaments to finish.");
          const eligible = (
            await run(
              "SELECT id FROM bc_users WHERE banned<=? AND verified=1 AND id IN (" +
                ids.map(() => "?").join(",") +
                ")",
              Date.now(),
              ...ids,
            )
          ).rows;
          if (eligible.length !== ids.length)
            return error("A player is ineligible. Wait for the suspension to end.");
          await nextRound(cup, ids);
          running = true;
        } else return error("Start with 2, 4 or 8 entrants.");
      }
      res.json({ ok: true });
    }),
  );
}
module.exports = { competition };
