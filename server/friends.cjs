// Presence lives only on the authoritative process. An open tab renews its lease.
function friends(app, service, { one, run }) {
  const lastSeen = new Map();
  function ping(id) {
    const now = Date.now();
    lastSeen.delete(id);
    lastSeen.set(id, now + 32000);
    for (const [uid, until] of lastSeen) {
      if (until > now) break;
      lastSeen.delete(uid);
    }
  }
  app.post("/api/presence", (req, res) => {
    ping(req.user.id);
    res.json({ ok: true });
  });
  app.get("/api/social", async (req, res) => {
    const id = req.user.id;
    ping(id);
    const states = new Map();
    for (const room of service.rooms.values()) {
      if (!["active", "paused", "waiting"].includes(room.status)) continue;
      for (const player of room.players)
        if (player.user && !player.left && (player.connected || room.clock)) {
          if (room.clock || !states.has(player.user))
            states.set(player.user, { code: room.clock ? room.code : undefined, ranked: !!room.clock });
        }
    }
    const people = (
      await run(
        `SELECT u.id,u.name,u.rating,f.sender,f.status,f.room,f.inviter,f.expires,g.item avatar
 FROM bc_friends f JOIN bc_users u ON u.id=CASE WHEN f.a=? THEN f.b ELSE f.a END
 LEFT JOIN bc_gear g ON g.user=u.id AND g.slot='avatar'
 WHERE (f.a=? OR f.b=?) AND (f.status!='blocked' OR f.sender=?) AND u.banned<=? ORDER BY u.name`,
        id,
        id,
        id,
        id,
        Date.now(),
      )
    ).rows;
    const list = people.map((p) => {
      const friend = p.status === "friends";
      const room = service.rooms.get(p.room);
      const invite =
        friend &&
        p.inviter !== id &&
        p.expires > Date.now() &&
        room?.status === "waiting" &&
        room.players[0].user === p.id
          ? p.room
          : undefined;
      const state = friend
        ? states.has(p.id)
          ? "In game"
          : lastSeen.get(p.id) > Date.now()
            ? "Online"
            : "Offline"
        : undefined;
      return {
        name: p.name,
        rating: p.rating,
        avatar: p.avatar,
        status: p.status === "pending" ? (p.sender === id ? "sent" : "received") : p.status,
        state,
        invite,
      };
    });
    res.json({ list, active: states.get(id) });
  });
  app.get("/api/players", async (req, res) => {
    const name = String(req.query.name || "").trim();
    if (!/^\w{1,20}$/.test(name)) return res.json([]);
    res.json(
      (
        await run(
          `SELECT name,rating,games,bio FROM bc_users u WHERE verified=1 AND banned<=? AND id<>?
 AND lower(substr(name,1,length(?)))=lower(?) AND NOT EXISTS(SELECT 1 FROM bc_friends f WHERE (a=? AND b=u.id OR b=? AND a=u.id) AND status='blocked')
 ORDER BY name LIMIT 10`,
          Date.now(),
          req.user.id,
          name,
          name,
          req.user.id,
          req.user.id,
        )
      ).rows,
    );
  });
  app.post("/api/friend", async (req, res) => {
    const id = req.user.id,
      { action, name, room } = req.body;
    const person = await one(
      "SELECT id FROM bc_users WHERE name=? AND verified=1 AND banned<=?",
      String(name),
      Date.now(),
    );
    const invalid = () =>
      res.status(400).json({ error: "That action is unavailable. Refresh friends and try again." });
    if (!person || person.id === id) return invalid();
    const [a, b] = [id, person.id].sort();
    let result;
    if (action === "request")
      result = await run(
        "INSERT OR IGNORE INTO bc_friends(a,b,sender,status) VALUES(?,?,?,'pending')",
        a,
        b,
        id,
      );
    else if (action === "accept")
      result = await run(
        "UPDATE bc_friends SET status='friends' WHERE a=? AND b=? AND sender=? AND status='pending'",
        a,
        b,
        person.id,
      );
    else if (action === "remove")
      result = await run(
        "DELETE FROM bc_friends WHERE a=? AND b=? AND (status!='blocked' OR sender=?)",
        a,
        b,
        id,
      );
    else if (action === "block")
      result = await run(
        "INSERT INTO bc_friends(a,b,sender,status) VALUES(?,?,?,'blocked') ON CONFLICT(a,b) DO UPDATE SET status='blocked',sender=excluded.sender,room=NULL WHERE status!='blocked'",
        a,
        b,
        id,
      );
    else if (action === "invite") {
      const lobby = service.rooms.get(room);
      if (!lobby || lobby.status !== "waiting" || lobby.players[0].user !== id || !lobby.players[0].connected)
        return invalid();
      result = await run(
        "UPDATE bc_friends SET inviter=?,room=?,expires=? WHERE a=? AND b=? AND status='friends'",
        id,
        room,
        Date.now() + 300000,
        a,
        b,
      );
    } else if (action === "decline")
      result = await run("UPDATE bc_friends SET room=NULL WHERE a=? AND b=? AND inviter=?", a, b, person.id);
    if (!result?.rowsAffected) return invalid();
    res.json({ ok: true });
  });
}
module.exports = { friends };
