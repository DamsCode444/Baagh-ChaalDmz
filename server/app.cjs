const express = require("express");
const http = require("node:http");
const path = require("node:path");
const crypto = require("node:crypto");
const { Server } = require("socket.io");
const { RoomStore } = require("./store.cjs");
const { RoomService, publicRoom } = require("./rooms.cjs");
const { createLogger, errorDetails } = require("./logging.cjs");

async function createServer(options) {
  if (!options.viewer && options.sendMail == null) {
    try { options = { ...options, sendMail: require("./accounts.cjs").mailer(process.env) }; }
    catch { throw Object.assign(Error(), { code: "INVALID_MAIL_SETTINGS" }); }
  }
  const root = options.root || path.resolve(__dirname, "..");
  const logger = options.logger || createLogger({ level: options.logLevel, filePath: options.logFile });
  let store;
  try {
    store = options.store || new RoomStore(options.database, logger);
    logger.info("server.initializing", { route: store.transport?.route, timeoutMs: options.database?.requestTimeoutMs ?? 5000 });
    if (!options.viewer) await store.init();
  } catch (error) {
    logger.error("server.initialization.failed", errorDetails(error));
    if (store) await store.close().catch(() => {});
    await logger.close(); throw error;
  }
  const app = express(); app.disable("x-powered-by");
  app.use((req, res, next) => { res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Referrer-Policy", "same-origin"); next(); });
  app.get("/health", (req, res) => res.json({ ok: true, now: Date.now() }));
  const { Registry, Histogram } = require("prom-client");
  const metrics = new Registry();
  const latency = new Histogram({ name: "baagh_command_seconds", help: "Socket command time including queue",
    labelNames: ["event", "outcome"], registers: [metrics] });
  app.get("/metrics", async (req,res) => {
    res.type(metrics.contentType).send(await metrics.metrics() +
      "baagh_rooms " + service.rooms.size + "\nbaagh_disconnect_backlog " + service.losses.size + "\n");
  });
  app.get("/ready", async (req,res) => {
    let timer;
    try {
      await Promise.race([store.client.execute("SELECT 1"), new Promise((_,reject) => {
        timer = setTimeout(reject, 2000);
      })]);
      if (service.losses.size || service.closing || (redis && !redis.ready())) throw Error();
      res.json({ok:true});
    } catch { res.status(503).json({ok:false}); }
    finally { clearTimeout(timer); }
  });
  // The checked-in HTML is also the standalone GitHub Pages game.
  const boardHtml = require("node:fs").readFileSync(path.join(root, "index.html"), "utf8")
    .replace("<!-- game-server -->", '<script src="/socket.io/socket.io.js"></script>');
  app.get("/", (req, res) => res.type("html").send(boardHtml));
  const dashboard = path.join(root,"public","dashboard");
  app.use("/dashboard/assets",express.static(path.join(dashboard,"assets")));
  app.get(["/dashboard","/collection","/history","/friends","/leaderboard","/settings","/tournaments","/watch","/profile/:name","/replay/:game"],
    (req,res)=>res.sendFile(path.join(dashboard,"index.html")));
  app.get("/play", (req,res)=>res.redirect("/"));
  app.get("/play/:code", (req,res)=>res.redirect("/?room="+encodeURIComponent(req.params.code)));
  // Never serve the project root: .env, server files and database stay private.
  for (const dir of ["css", "js", "img"]) app.use(`/${dir}`, express.static(path.join(root, dir), { dotfiles: "deny" }));

  const httpServer = http.createServer(app);
  const origins = options.allowedOrigins || [];
  const io = new Server(httpServer, {
    maxHttpBufferSize: 8192,
    allowRequest(req, callback) {
      const origin = req.headers.origin;
      let allowed = !origin;
      if (origin) {
        try { allowed = origins.length ? origins.includes(origin) : new URL(origin).host === req.headers.host; }
        catch { allowed = false; }
      }
      if (!allowed) logger.warn("socket.rejected", { error: "ORIGIN_NOT_ALLOWED" });
      callback(null, allowed);
    },
    ...(origins.length ? { cors: { origin: origins, credentials: true } } : {})
  });
  const service = new RoomService(store, io, { ...options, logger });
  let redis;
  const limits = new Map();
  let api;
  try {
    redis=await require("./redis.cjs").connectRedis(io,options,logger);
    if (!options.viewer) await service.init();
    else await store.client.execute("SELECT code FROM baagh_chaal_rooms LIMIT 1");
  }
  catch (error) { redis?.close(); logger.error("server.roomRestore.failed", errorDetails(error)); await new Promise(resolve => io.close(resolve)); await store.close().catch(() => {}); await logger.close(); throw error; }
  // Only trust a directly connected proxy configured to append the client IP.
  function clientIP(req) {
    const peer=req.socket.remoteAddress;
    if (!options.trustedProxies?.includes(peer)) return peer;
    const last=req.headers["x-forwarded-for"]?.split(",").at(-1).trim();
    return require("node:net").isIP(last) ? last : peer;
  }
  function withinLimit(socket, event) {
    if (options.rateLimits === false) return true;
    const key = `${clientIP(socket.request)}:${event === "room:create" ? "create" : "event"}`;
    const now = Date.now(), windowMs = event === "room:create" ? 600000 : 60000;
    let entry = limits.get(key);
    if (!entry || entry.until <= now) { entry = { count: 0, until: now + windowMs }; limits.set(key, entry); }
    return ++entry.count <= (event === "room:create" ? 30 : 120);
  }
  app.use("/api",(req,res,next)=>{
    const origin=req.headers.origin;
    if(origin && origins.includes(origin)) {
      res.set("Access-Control-Allow-Origin",origin);
      res.set("Access-Control-Allow-Credentials","true");
      res.set("Access-Control-Allow-Headers","Content-Type");
      res.set("Access-Control-Allow-Methods","GET, POST, OPTIONS");
      res.vary("Origin");
      if(req.method==="OPTIONS")return res.sendStatus(204);
    }
    next();
  });
  app.use("/api",express.json({limit:"8kb"}),(req,res,next)=>{
    const origin=req.headers.origin;
    if (origin && (origins.length ? !origins.includes(origin) : !["http://","https://"].some(prefix=>origin===prefix+req.headers.host)))
      return res.status(403).json({error:"Origin denied."});
    if (options.rateLimits!==false) {
      const key=clientIP(req)+(req.method==="GET"?":read":req.path.startsWith("/auth/")?":auth":":api");
      let entry=limits.get(key);
      if(!entry || entry.until<Date.now()) {entry={until:Date.now()+60000,count:0};limits.set(key,entry);}
      if(++entry.count>(key.endsWith(":auth")?12:key.endsWith(":read")?180:60))return res.status(429).json({error:"Please wait a minute."});
    }
    next();
  });
  if (!options.viewer) {
    try {
      api=require("./accounts.cjs").accounts(app,store.client,options);
      require("./dashboard.cjs").dashboard(app,service,api);
      await require("./competition.cjs").competition(app,service,api,options);
    } catch (error) {
      redis?.close(); await new Promise(resolve=>io.close(resolve));
      await store.close(); await logger.close(); throw error;
    }
  }
  app.use((req,res)=>res.status(404).json({error:"NOT_FOUND"}));
  app.use((err,req,res,next)=>{
    logger.error("http.failed",errorDetails(err));
    res.status(err.status||503).json({error:err.status?"Invalid request.":"Service unavailable. Try again shortly."});
  });
  io.on("connection", socket => {
    let commands = Promise.resolve(), queueDepth = 0;
    logger.info("socket.connected", { socket: socket.id, transport: socket.conn.transport.name });
    socket.conn.on("upgrade", transport => logger.info("socket.transport.changed", { socket: socket.id, transport: transport.name }));
    const events = { "room:watch":"watch","room:seat":"takeSeat", "room:create": "create", "room:join": "join", "room:resume": "resume", "room:sync": "sync",
      "game:move": "move", "game:resign": "resign", "game:rematch": "rematch", "room:leave": "leave" };
    for (const [event, method] of Object.entries(events)) socket.on(event, (request, ack) => {
      if (queueDepth >= 8 || !withinLimit(socket,event)) {
        if (typeof ack === "function") ack({ok:false,error:"RATE_LIMITED"});
        return;
      }
      const received = Date.now(), trace = crypto.randomUUID().slice(0, 8);
      const fields = { trace, socket: socket.id, event,
        room: typeof request?.roomId === "string" && /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/.test(request.roomId.toUpperCase()) ? request.roomId.toUpperCase() : socket.data.roomCode,
        request: typeof request?.requestId === "string" ? crypto.createHash("sha256").update(request.requestId).digest("hex").slice(0, 12) : undefined };
      logger.info("request.received", { ...fields, queueDepth: ++queueDepth });
      let step = "socket queue";
      const slow = setTimeout(() => logger.warn("request.waiting", { ...fields, step, durationMs: Date.now() - received }), 3000); slow.unref();
      commands = commands.catch(() => {}).then(() => logger.withContext(fields, async () => {
        step = "room operation";
        logger.info("request.started", { waitMs: Date.now() - received, queueDepth });
        const reply = result => {
          latency.observe({event, outcome: result.ok ? "ok" : "error"},(Date.now()-received)/1000);
          logger[result.ok ? "info" : "warn"]("request.completed", { durationMs: Date.now() - received, outcome: result.ok ? "ok" : "error",
            error: result.error, room: result.room?.code || fields.room, version: result.room?.version });
          if (typeof ack === "function") ack(result);
        };
        try {
          if (service.closing) return reply({ ok: false, error: "SERVER_RESTARTING" });
          if (!socket.connected) { logger.warn("request.cancelled", { outcome: "disconnected", durationMs: Date.now() - received }); return; }

          try {
            if(options.viewer && method!=="watch" && !(method==="leave" && socket.data.watching))
              return reply({ok:false,error:"ROOM_CLOSED"});
            if (["create","join","takeSeat"].includes(method) ||
                (service.rooms.get(socket.data.roomCode)?.clock && !socket.data.watching))
              socket.account=await api?.identity(socket.request);
            const result = await service[method](socket, request);
            if (["create", "join"].includes(method)) { socket.emit("room:joined", result); logger.info("room.result.sent", { room: result.room.code }); }
            reply(result);
          } catch (error) {
            const known = ["GAME_OVER", "INVALID_POSITION", "ILLEGAL_MOVE"].includes(error.code) || error.constructor.name === "GameError";
            logger[known ? "warn" : "error"]("request.failed", { durationMs: Date.now() - received, ...errorDetails(error) });
            const room = socket.data.roomCode && service.rooms.get(socket.data.roomCode);
            let cause = error, timeout = false;
            for (let depth = 0; cause && depth < 8; depth++, cause = cause.cause) {
              if (cause.name === "TimeoutError") timeout = true;
            }
            reply({ ok: false, error: known ? error.code : timeout ? "DATABASE_TIMEOUT" : "DATABASE_UNAVAILABLE", ...(room ? { room: publicRoom(room) } : {}) });
          }
        } finally {
          clearTimeout(slow); queueDepth--;
        }
      }));
    });
    socket.on("disconnect", reason => {
      logger.info("socket.disconnected", { socket: socket.id, room: socket.data.roomCode, reason });
      logger.withContext({ socket: socket.id, event: "disconnect", room: socket.data.roomCode }, () =>
        service.disconnected(socket).catch(error => logger.error("room.disconnect.failed", errorDetails(error))));
    });
  });
  let sweeping = false, nextMaintenance=Date.now()+3600000;
  const timer = setInterval(async () => {
    if (sweeping) return; sweeping = true;
    try {
      if(!options.viewer) {
        await service.sweep(); await service.advance();
        if(Date.now() >= nextMaintenance) {
          nextMaintenance=Date.now()+3600000;
          const now=Date.now();
          await store.client.batch(["bc_links","bc_sessions"].map(table=>({
            sql:"DELETE FROM "+table+" WHERE expires<=?",args:[now]
          })),"write");
          await store.purgeExpired(now);
        }
      }
    }
    catch (error) { logger.error("room.cleanup.failed", errorDetails(error)); }
    finally { sweeping = false; }
    for (const [key, value] of limits) if (value.until <= Date.now()) limits.delete(key);
  }, options.sweepIntervalMs || 1000);
  timer.unref();
  return {
    app, io, httpServer, service, store, logger,
    listen(port = 3000, host = "0.0.0.0") {
      return new Promise((resolve, reject) => {
        httpServer.once("error", reject);
        httpServer.listen(port, host, () => { httpServer.removeListener("error", reject); logger.info("server.ready", { port: httpServer.address().port, rooms: service.rooms.size }); resolve(httpServer.address()); });
      });
    },
    async close() {
      service.closing = true; clearInterval(timer);
      await new Promise(resolve => io.close(resolve));
      redis?.close(); await service.drain(); await store.close();
      logger.info("server.stopped"); await logger.close();
    }
  };
}
module.exports = { createServer };
