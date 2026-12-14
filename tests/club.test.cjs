const test = require("node:test");
const assert = require("node:assert/strict");
const { io } = require("socket.io-client");
const { createServer } = require("../server/app.cjs");
const { randomUUID } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");

async function fixture(t, options = {}) {
  const server = await createServer({
    database: { url: ":memory:" },
    rateLimits: false,
    logLevel: "silent",
    sweepIntervalMs: 60000,
    ...options,
  });
  const url = "http://127.0.0.1:" + (await server.listen(0, "127.0.0.1")).port;
  const sockets = [];
  t.after(async () => {
    for (const s of sockets) s.disconnect();
    await server.close();
  });
  async function api(route, data, cookie, expected = 200) {
    const res = await fetch(url + "/api/" + route, {
      method: data ? "POST" : "GET",
      headers: { "content-type": "application/json", cookie: cookie || "" },
      body: data ? JSON.stringify(data) : undefined,
    });
    const value = await res.json();
    assert.equal(res.status, expected, JSON.stringify(value));
    return { value, cookie: res.headers.get("set-cookie")?.split(";")[0] };
  }
  function client(cookie) {
    const s = io(url, {
      transports: ["websocket"],
      reconnection: false,
      extraHeaders: { cookie: cookie || "" },
    });
    sockets.push(s);
    return Object.assign((event, payload) => s.timeout(4000).emitWithAck(event, payload), { socket: s });
  }
  const register = async (name) =>
    (await api("auth/register", { name, email: name + "@example.org", password: "long-demo-password" }))
      .cookie;
  return { server, client, api, register, url };
}

test("friends require consent, invitations require ownership, and blocks revoke visibility", async (t) => {
  const { api, client, register } = await fixture(t);
  const a = await register("Alpha"),
    b = await register("Beta"),
    c = await register("Gamma");
  const relations = async (cookie) => (await api("social", null, cookie)).value.list;
  await api("social", null, null, 401);
  await api("friend", { action: "request", name: "Beta" }, a);
  assert.equal((await relations(b))[0].status, "received");
  await api("friend", { action: "accept", name: "Beta" }, a, 400);
  await api("friend", { action: "accept", name: "Alpha" }, b);
  assert.equal((await relations(a))[0].state, "Online");
  const host = client(a);
  const room = (await host("room:create", { side: "goat" })).room.code;
  await api("friend", { action: "invite", name: "Alpha", room }, b, 400);
  await api("friend", { action: "invite", name: "Gamma", room }, a, 400);
  await api("friend", { action: "invite", name: "Beta", room }, a);
  assert.equal((await relations(b))[0].invite, room);
  assert.deepEqual(await relations(c), []);
  await api("friend", { action: "block", name: "Alpha" }, b);
  assert.deepEqual(await relations(a), []);
  await api("friend", { action: "remove", name: "Beta" }, a, 400);
  await api("friend", { action: "request", name: "Beta" }, a, 400);
  assert.deepEqual((await api("players?name=Bet", null, a)).value, []);
});
test("equipment and archived match details stay scoped to each player", async (t) => {
  const { register, api, client } = await fixture(t);
  const a = await register("Alpha"),
    b = await register("Beta");
  await api("gear", { slot: "tiger", item: "silver" }, a, 403);
  await api("gear", { slot: "board", item: "jade" }, a, 400);
  await api("gear", { slot: "board", item: "slate" }, a);
  assert.equal((await api("summary", null, a)).value.gear.board, "slate");
  assert.deepEqual((await api("gear", null, b)).value, {});
  const p = client(a),
    q = client();
  const roomId = (await p("room:create", { side: "tiger" })).room.code;
  const { room } = await q("room:join", { roomId });
  const move = (s, r, from, to) =>
    s("game:move", {
      roomId,
      gameId: room.gameId,
      moveId: randomUUID(),
      expectedVersion: r.version,
      from,
      to,
    });
  const first = await move(q, room, null, 6);
  await move(p, first.room, 0, 12);
  await q("game:resign", { roomId, gameId: room.gameId });
  const summary = (await api("summary", null, a)).value;
  assert.equal(summary.average, 1);
  assert.equal(summary.best, 1);
  assert.equal(summary.xp, 0);
  assert.deepEqual((await api("matches?game=" + room.gameId, null, b)).value.rows, []);
});
test("forwarded addresses split limits only for explicitly trusted proxies", async (t) => {
  for (const trust of [false, true]) {
    const { url } = await fixture(t, { rateLimits: true, trustedProxies: trust ? ["127.0.0.1"] : [] });
    const request = async (ip) =>
      (
        await fetch(url + "/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
          body: "{}",
        })
      ).status;
    for (let i = 0; i < 12; i++) assert.equal(await request("192.0.2.1"), 400);
    assert.equal(await request("192.0.2.2, 192.0.2.1"), 429);
    assert.equal(await request("192.0.2.2"), trust ? 400 : 429);
  }
});

test("verification and recovery links are single use and reset revokes the old session", async (t) => {
  const links = {};
  const { api } = await fixture(t, {
    sendMail: async (to, kind, key) => {
      links[kind] = key;
    },
  });
  const data = { name: "Playable", email: "play@example.org", password: "a-long-password" };
  assert.equal((await api("auth/register", data)).cookie, undefined);
  await api("auth/login", data, null, 403);
  await api("auth/verify", { key: links.verify });
  await api("auth/verify", { key: links.verify }, null, 400);
  const { cookie } = await api("auth/login", data);
  await api("auth/recover", { email: data.email });
  const reset = { key: links.reset, password: "a-new-password" };
  await api("auth/reset", reset);
  await api("auth/reset", reset, null, 400);
  assert.equal((await api("me", undefined, cookie)).value.user, null);
  await api("auth/login", data, null, 401);
  await api("auth/login", { ...data, password: reset.password });
});

test("ranked seats, viewer isolation, atomic timeout rating and permanent replay", async (t) => {
  let now = 1000;
  const { server, api, register, client } = await fixture(t, {
    now: () => now,
    clockMs: 200,
    roomTtlMs: 2000,
  });
  const cookies = await Promise.all(["Aaa", "Bbb"].map(register));
  const replies = await Promise.all(cookies.map((c) => api("queue", { join: true }, c)));
  const roomId = replies.find((r) => r.value.code).value.code;
  const players = cookies.map(client);
  const seats = await Promise.all(players.map((p) => p("room:seat", { roomId })));
  const viewer = client();
  const { room } = await viewer("room:watch", { roomId });
  assert(room.clock);
  const action = {
    roomId,
    gameId: room.gameId,
    expectedVersion: room.version,
    from: null,
    to: 6,
    moveId: randomUUID(),
  };
  assert.equal((await viewer("game:move", action)).ok, false);
  const goat = seats.findIndex((s) => s.player.side === "goat");
  assert.equal((await players[goat]("game:move", action)).ok, true);
  now += 201;
  await server.service.sweep();
  assert.equal(server.service.rooms.get(roomId).game.winner, "Goats");
  await players[goat]("room:leave", { roomId });
  const leaders = (await api("leaders")).value;
  assert.deepEqual(
    leaders.map((p) => [p.rating, p.games]),
    [
      [1216, 1],
      [1184, 1],
    ],
  );
  now += 2100;
  await server.service.sweep();
  assert.equal((await api("hub", null, cookies[0])).value.history[0].data.actions[0].to, 6);
  for (const [i, cookie] of cookies.entries()) {
    const summary = (await api("summary", null, cookie)).value;
    assert.equal(summary.games, 1);
    assert.equal(summary.xp, i === goat ? 30 : 20);
    assert.equal(summary.duration, 201);
    assert.equal(summary.moves, 1);
    const match = (await api("matches", null, cookie)).value.rows[0];
    assert.equal(match.delta, i === goat ? 16 : -16);
    assert.equal(match.outcome, i === goat ? "Win" : "Loss");
  }
  const invite = await players[goat]("room:create", { side: "goat" });
  assert.equal((await viewer("room:watch", { roomId: invite.room.code })).ok, false);
});

test("moderation and four-player knockout progression", async (t) => {
  let now = 1000;
  const { api, server, register } = await fixture(t, { now: () => now, clockMs: 100, admins: "director" });
  const db = server.store.client;
  const cookies = [];
  for (const name of ["Alpha", "Beta", "Delta", "Gamma"]) cookies.push(await register(name));
  await db.execute(
    "INSERT INTO bc_users(id,name,email,verified) VALUES('director','Referee','admin@example.org',1)",
  );
  const raw = "a".repeat(64),
    admin = "bc_session=" + raw;
  await db.execute({
    sql: "INSERT INTO bc_sessions VALUES(?,?,?)",
    args: [
      require("node:crypto").createHash("sha256").update(raw).digest("hex"),
      "director",
      Date.now() + 60000,
    ],
  });
  await api("cup", { action: "create", title: "Open Cup" }, admin);
  const getCup = async () => (await api("hub", null, admin)).value.cups[0];
  const { id } = await getCup();
  for (const c of cookies) await api("cup", { action: "join", id }, c);
  await api("cup", { action: "start", id }, admin);
  now += 101;
  await server.service.sweep();
  await api("queue", { join: true }, cookies[1], 409);
  await server.service.advance();
  now += 101;
  await server.service.sweep();
  await server.service.advance();
  const cup = await getCup();
  assert.equal(cup.rounds.length, 2);
  assert.equal(cup.winner, cup.players[3].id);
  await api("report", { name: "Beta", reason: "Example report for review" }, cookies[0]);
  await api("reports", null, cookies[1], 403);
  const report = (await api("reports", null, admin)).value[0];
  await api("review", { id: report.id, status: "suspended" }, admin);
  assert.equal((await api("me", null, cookies[1])).value.user, null);
});

test("a ranked clock settles once after downtime longer than room retention", async (t) => {
  let now = 1000;
  const database = {
    url: pathToFileURL(path.join(mkdtempSync(path.join(tmpdir(), "baagh-")), "test.db")).href,
  };
  const options = { database, now: () => now, clockMs: 100, roomTtlMs: 250 };
  const owner = await fixture(t, options);
  const a = await owner.register("FastGoat"),
    b = await owner.register("FastTiger");
  await owner.api("queue", { join: true }, a);
  const roomId = (await owner.api("queue", { join: true }, b)).value.code;
  await owner.server.close();
  now += 500;
  const next = await fixture(t, options);
  await next.server.service.sweep();
  assert.equal(next.server.service.rooms.get(roomId).game.resultReason, "timeout");
  assert.deepEqual(
    (await next.api("leaders")).value.map((p) => p.games),
    [1, 1],
  );
});

test(
  "Redis viewer receives the owner's committed moves without resetting seats",
  { skip: !process.env.TEST_REDIS_URL },
  async (t) => {
    const database = {
      url: pathToFileURL(path.join(mkdtempSync(path.join(tmpdir(), "baagh-")), "test.db")).href,
    };
    const options = { database, redisUrl: process.env.TEST_REDIS_URL, redisPrefix: randomUUID() };
    const owner = await fixture(t, options);
    const a = await owner.register("RedGoat"),
      b = await owner.register("RedTiger");
    await owner.api("queue", { join: true }, a);
    const roomId = (await owner.api("queue", { join: true }, b)).value.code;
    const players = [owner.client(a), owner.client(b)];
    const seats = await Promise.all(players.map((p) => p("room:seat", { roomId })));
    const replica = await fixture(t, { ...options, viewer: true });
    const view = replica.client();
    const { room } = await view("room:watch", { roomId });
    assert(room.players.every((p) => p.connected));
    assert.equal((await view("game:resign", { roomId, gameId: room.gameId })).ok, false);
    const update = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("missing update")), 3000);
      view.socket.once("room:state", (state) => {
        clearTimeout(timer);
        resolve(state);
      });
    });
    await players[seats.findIndex((s) => s.player.side === "goat")]("game:move", {
      roomId,
      gameId: room.gameId,
      moveId: randomUUID(),
      expectedVersion: room.version,
      from: null,
      to: 12,
    });
    assert.equal((await update).game.board[12], "goat");
  },
);
