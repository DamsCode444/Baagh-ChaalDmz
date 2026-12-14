const Redis = require("ioredis");
const { createAdapter } = require("@socket.io/redis-adapter");

async function connectRedis(io, options, logger) {
  if (!options.redisUrl) {
    if (options.viewer) throw Object.assign(Error(), { code: "VIEWER_REQUIRES_REDIS" });
    return null;
  }
  const pub = new Redis(options.redisUrl, {
    lazyConnect: true,
    connectTimeout: 4000,
    maxRetriesPerRequest: 1,
    commandTimeout: 5000,
  });
  const sub = pub.duplicate();
  for (const client of [pub, sub]) client.on("error", () => logger.error("redis.connection.failed"));
  const close = () => {
    pub.disconnect();
    sub.disconnect();
  };
  try {
    await Promise.all([pub.connect(), sub.connect()]);
    io.adapter(createAdapter(pub, sub, { key: options.redisPrefix || "baagh" }));
    return { close, ready: () => pub.status === "ready" && sub.status === "ready" };
  } catch {
    close();
    throw Object.assign(Error(), { code: "REDIS_UNAVAILABLE" });
  }
}
module.exports = { connectRedis };
