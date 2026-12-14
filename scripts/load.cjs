const { createServer } = require("../server/app.cjs");
const { io } = require("socket.io-client");
const { randomUUID } = require("node:crypto");
const assert = require("node:assert/strict");
async function main() {
  const pairs = Number(process.env.LOAD_PAIRS || 10);
  assert(Number.isInteger(pairs) && pairs > 0 && pairs <= 100, "LOAD_PAIRS must be 1–100");
  const server = await createServer({
    database: { url: ":memory:" },
    rateLimits: false,
    logLevel: "silent",
    sendMail: false,
  });
  const base = "http://127.0.0.1:" + (await server.listen(0, "127.0.0.1")).port;
  const timings = [];
  async function request(socket, event, data) {
    const start = performance.now();
    const result = await socket.timeout(10000).emitWithAck(event, data);
    timings.push(performance.now() - start);
    assert(result.ok, result.error);
    return result.room;
  }
  async function pair() {
    const [a, b] = [0, 1].map(() => io(base, { transports: ["websocket"], reconnection: false }));
    try {
      const roomId = (await request(a, "room:create", { side: "goat" })).code;
      let room = await request(b, "room:join", { roomId });
      for (const [player, from, to] of [
        [a, null, 6],
        [b, 0, 12],
      ]) {
        room = await request(player, "game:move", {
          roomId,
          gameId: room.gameId,
          expectedVersion: room.version,
          moveId: randomUUID(),
          from,
          to,
        });
      }
      const state = await request(a, "room:sync", { roomId });
      assert.equal(state.version, room.version);
      assert.equal(state.game.captured, 1);
    } finally {
      a.disconnect();
      b.disconnect();
    }
  }
  try {
    const results = await Promise.allSettled(Array.from({ length: pairs }, pair));
    timings.sort((a, b) => a - b);
    const failures = results.filter((r) => r.status === "rejected");
    console.log({
      pairs,
      failed: failures.length,
      commands: timings.length,
      p95Ms: Math.round(timings[Math.ceil(timings.length * 0.95) - 1]),
    });
    if (failures.length) throw failures[0].reason;
  } finally {
    await server.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
