const schema = [
  "CREATE TABLE IF NOT EXISTS bc_friends(a TEXT,b TEXT,sender TEXT,status TEXT,inviter TEXT,room TEXT,expires INTEGER,PRIMARY KEY(a,b))",
  "CREATE INDEX IF NOT EXISTS bc_friends_b ON bc_friends(b)",
  "CREATE TABLE IF NOT EXISTS bc_gear(user TEXT,slot TEXT,item TEXT,PRIMARY KEY(user,slot))",
];
const slots = {
  tiger: ["bengal", "shadow", "silver"],
  goat: ["ivory", "jade", "bronze"],
  board: ["walnut", "slate", "brass"],
  avatar: ["tiger", "goat", "peak"],
  frame: ["gold", "frost", "ember"],
  effect: ["dust", "ice", "fire"],
};
function dashboard(app, service, { one, run }) {
  require("./friends.cjs").friends(app, service, { one, run });
  app.get("/api/player/:name", async (req, res) => {
    const row = await one(
      "SELECT name,rating,games,bio FROM bc_users WHERE name=? AND verified=1 AND banned<=?",
      req.params.name,
      Date.now(),
    );
    if (!row) return res.status(404).json({ error: "Player unavailable." });
    res.json(row);
  });
  app.get("/api/matches", async (req, res) => {
    const { id } = req.user,
      game = String(req.query.game || "");
    const offset = Math.min(100000, Math.max(0, parseInt(req.query.offset, 10) || 0));
    const rows = (
      await run(
        `SELECT game,ended,data,result,delta,goat=? AS asGoat FROM bc_history
 WHERE (goat=? OR tiger=?) AND (?='' OR game=?) ORDER BY ended DESC, game LIMIT 21 OFFSET ?`,
        id,
        id,
        id,
        game,
        game,
        offset,
      )
    ).rows;
    res.json({
      more: rows.length > 20,
      rows: rows.slice(0, 20).map((r) => {
        const data = JSON.parse(r.data);
        const side = r.asGoat ? "Goats" : "Tigers";
        return {
          game: r.game,
          ended: r.ended,
          side,
          opponent: r.asGoat ? data.tiger : data.goat,
          outcome: r.result === "Draw" ? "Draw" : r.result === side ? "Win" : "Loss",
          delta: r.delta == null ? null : r.asGoat ? r.delta : -r.delta,
          data,
        };
      }),
    });
  });
  app.get("/api/gear", async (req, res) =>
    res.json(
      Object.fromEntries(
        (await run("SELECT slot,item FROM bc_gear WHERE user=?", req.user.id)).rows.map((r) => [
          r.slot,
          r.item,
        ]),
      ),
    ),
  );
  app.post("/api/gear", async (req, res) => {
    const { slot, item } = req.body;
    if (typeof slot !== "string" || !Object.hasOwn(slots, slot) || !slots[slot].includes(item))
      return res.status(400).json({ error: "Unknown item." });
    if (slots[slot].indexOf(item) === 2 && req.user.games < 5)
      return res.status(403).json({ error: "Finish five ranked games to unlock." });
    await run(
      "INSERT INTO bc_gear VALUES(?,?,?) ON CONFLICT(user,slot) DO UPDATE SET item=excluded.item",
      req.user.id,
      slot,
      item,
    );
    res.json({ ok: true });
  });
  app.get("/api/summary", async (req, res) => {
    const id = req.user.id;
    // Keep archived matches as the single source of XP and outcome statistics.
    const stats = await one(
      `WITH plays AS (
 SELECT ended, game, coalesce(tiger=?,0) AS t, result, delta, data,
 CASE WHEN (goat=? AND result='Goats') OR (tiger=? AND result='Tigers') THEN 1 ELSE 0 END won,
 json_extract(data,'$.duration') AS elapsed
 FROM bc_history WHERE (goat=? OR tiger=?) AND goat IS NOT tiger
 ), streaks AS (
 SELECT *,sum(1-won) OVER(ORDER BY ended,game ROWS UNBOUNDED PRECEDING) AS streak FROM plays
 )
 SELECT count(*) games,coalesce(sum(won),0) wins,count(elapsed) timed,total(elapsed) duration,
 total(CASE WHEN delta IS NULL THEN 0 ELSE 20+won*10 END) xp,
 total(t) tigers,total(1-t) goats, total(json_array_length(data,'$.actions')) moves,total(won*t) tigerWins,total(won*(1-t)) goatWins,
 total(CASE WHEN json_extract(data,'$.reason')='trapped' AND t=0 THEN 1 ELSE 0 END) traps,
 (SELECT coalesce(max(n),0) FROM (SELECT sum(won) n FROM streaks GROUP BY streak)) best,
 (SELECT count(*) FROM plays,json_each(plays.data,'$.actions') a WHERE t=1 AND json_extract(a.value,'$.over') IS NOT NULL) captures
 FROM plays`,
      id,
      id,
      id,
      id,
      id,
    );
    const gear = Object.fromEntries(
      (await run("SELECT slot,item FROM bc_gear WHERE user=?", id)).rows.map((r) => [r.slot, r.item]),
    );
    res.json({ ...stats, average: stats.tigers ? stats.captures / stats.tigers : 0, gear });
  });
}
module.exports = { schema, dashboard };
