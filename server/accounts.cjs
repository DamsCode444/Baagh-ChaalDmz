const crypto = require("node:crypto");
const { promisify } = require("node:util");
const nodemailer = require("nodemailer");
const scrypt = promisify(crypto.scrypt);
const token = () => crypto.randomBytes(32).toString("hex");
const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");
const derive = (password, salt) => scrypt(password, salt, 64, { N: 65536, maxmem: 128 * 1024 * 1024 });
const schema = [
  ...require("./dashboard.cjs").schema,
  "CREATE TABLE IF NOT EXISTS bc_users(id TEXT PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE,email TEXT UNIQUE COLLATE NOCASE,password TEXT,verified INTEGER,rating INTEGER DEFAULT 1200,games INTEGER DEFAULT 0,banned INTEGER DEFAULT 0,bio TEXT DEFAULT '')",
  "CREATE TABLE IF NOT EXISTS bc_links(hash TEXT PRIMARY KEY,user TEXT REFERENCES bc_users(id),kind TEXT,expires INTEGER,UNIQUE(user,kind))",
  "CREATE TABLE IF NOT EXISTS bc_sessions(hash TEXT PRIMARY KEY,user TEXT REFERENCES bc_users(id),expires INTEGER)",
  "CREATE TABLE IF NOT EXISTS bc_reports(id TEXT PRIMARY KEY,reporter TEXT,target TEXT,reason TEXT,created INTEGER,status TEXT DEFAULT 'open',reviewer TEXT)",
  "CREATE TABLE IF NOT EXISTS bc_cups(id TEXT PRIMARY KEY,data TEXT)",
  "CREATE TABLE IF NOT EXISTS bc_history(game TEXT PRIMARY KEY,goat TEXT,tiger TEXT,result TEXT,ended INTEGER,data TEXT,delta INTEGER)",
  "CREATE INDEX IF NOT EXISTS bc_goat_games ON bc_history(goat,ended)",
  "CREATE INDEX IF NOT EXISTS bc_tiger_games ON bc_history(tiger,ended)",
  `CREATE TRIGGER IF NOT EXISTS bc_rate AFTER INSERT ON bc_history WHEN NEW.delta IS NOT NULL BEGIN
   UPDATE bc_users SET games=games+1, rating=rating+CASE WHEN id=NEW.goat THEN NEW.delta ELSE -NEW.delta END
   WHERE id IN (NEW.goat,NEW.tiger); END`,
];

function mailer(env) {
  if (!env.SMTP_HOST) {
    if (env.NODE_ENV === "production") throw Error("Configure SMTP for production");
    return null;
  }
  const base = new URL(env.PUBLIC_BASE_URL);
  if (
    !env.SMTP_FROM ||
    !!env.SMTP_USER !== !!env.SMTP_PASSWORD ||
    !["https:", "http:"].includes(base.protocol) ||
    (env.NODE_ENV === "production" && base.protocol !== "https:")
  )
    throw Error("Invalid email configuration");
  const port = Number(env.SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid SMTP port");
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: env.NODE_ENV === "production" && port !== 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
  });
  return (to, kind, key) => {
    const url = new URL(base);
    url.hash = kind + "=" + key;
    const title = kind === "verify" ? "Verify your email" : "Reset your password";
    return transport.sendMail({
      to,
      from: env.SMTP_FROM,
      subject: "Baagh-Chaal | " + title,
      text: title + "\n" + url.href + "\nIgnore this message if you did not request it.",
    });
  };
}

function accounts(app, db, options) {
  const send = options.sendMail;
  const admins = new Set(
    (options.admins ?? process.env.ADMIN_USER_IDS ?? "").split(",").map((s) => s.trim()),
  );
  const run = (sql, ...args) => db.execute({ sql, args });
  const one = async (...args) => (await run(...args)).rows[0];
  const cookie = (req) =>
    digest(req.headers.cookie?.match(/(?:^|;\s*)bc_session=([a-f0-9]{64})(?:;|$)/)?.[1] || "");
  async function identity(req) {
    if (!req.headers.cookie?.includes("bc_session=")) return null;
    const user = await one(
      `SELECT u.id,name,rating,games,bio FROM bc_sessions s JOIN bc_users u ON u.id=s.user
      WHERE s.hash=? AND s.expires>? AND u.banned<=? AND u.verified=1`,
      cookie(req),
      Date.now(),
      Date.now(),
    );
    return user ? { ...user, admin: admins.has(user.id) } : null;
  }
  async function issue(user, kind) {
    const key = token(),
      life = kind === "verify" ? 86400000 : 1800000;
    const result = await run(
      `INSERT INTO bc_links(hash,user,kind,expires) VALUES(?,?,?,?)
      ON CONFLICT(user,kind) DO UPDATE SET hash=excluded.hash,expires=excluded.expires WHERE expires<?`,
      digest(key),
      user.id,
      kind,
      Date.now() + life,
      Date.now() + life - 60000,
    );
    if (result.rowsAffected) {
      try {
        await send(user.email, kind, key);
      } catch {
        await run("DELETE FROM bc_links WHERE hash=?", digest(key));
        throw Error("Mail unavailable");
      }
    }
  }
  const fail = (res, error, status = 400) => res.status(status).json({ error });
  app.use("/api", async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.method !== "GET" && (!req.is("application/json") || !req.body || Array.isArray(req.body)))
      return fail(res, "JSON required");
    req.user = await identity(req);
    next();
  });
  app.get("/api/me", (req, res) => res.json({ user: req.user, mail: !!send }));
  app.post("/api/auth/:action", async (req, res) => {
    const { action } = req.params;
    const { password, key } = req.body || {};
    const email = String(req.body?.email || "")
      .trim()
      .toLowerCase();
    const name = String(req.body?.name || "").trim();
    if (action === "logout") {
      await run("DELETE FROM bc_sessions WHERE hash=?", cookie(req));
      res.clearCookie("bc_session");
      return res.json({ ok: true });
    }
    if (action === "verify" || action === "reset") {
      if (typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key)) return fail(res, "Invalid link.");
      if (action === "reset" && !validPassword(password)) return fail(res, "Use 12–128 characters.");
      const salt = token();
      const value = action === "reset" ? salt + ":" + (await derive(password, salt)).toString("hex") : 1;
      const where = "SELECT user FROM bc_links WHERE hash=? AND kind=? AND expires>?";
      const args = [digest(key), action, Date.now()];
      const result = await db.batch(
        [
          {
            sql:
              "UPDATE bc_users SET " +
              (action === "reset" ? "password" : "verified") +
              "=? WHERE id=(" +
              where +
              ")",
            args: [value, ...args],
          },
          ...(action === "reset"
            ? [{ sql: "DELETE FROM bc_sessions WHERE user IN (" + where + ")", args }]
            : []),
          { sql: "DELETE FROM bc_links WHERE hash=? AND kind=?", args: args.slice(0, 2) },
        ],
        "write",
      );
      return result[0].rowsAffected
        ? res.json({ message: "Success. Sign in to play." })
        : fail(res, "This link has expired or was used.");
    }
    if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email) || email.length > 254)
      return fail(res, "Enter a valid email.");
    let user = await one("SELECT * FROM bc_users WHERE email=?", email);
    if (action === "recover") {
      if (!send) return fail(res, "Email delivery is disabled on this development server.");
      if (user) await issue(user, user.verified ? "reset" : "verify");
      return res.json({ message: "Check your email for a recovery or verification link if registered." });
    }
    if (!validPassword(password)) return fail(res, "Use a password of 12–128 characters.");
    if (action === "register") {
      if (!/^\w{3,20}$/.test(name)) return fail(res, "Use 3–20 letters, numbers or underscores.");
      const salt = token(),
        id = crypto.randomUUID();
      const hash = salt + ":" + (await derive(password, salt)).toString("hex");
      const inserted = await run(
        "INSERT OR IGNORE INTO bc_users(id,name,email,password,verified) VALUES(?,?,?,?,?)",
        id,
        name,
        email,
        hash,
        send ? 0 : 1,
      );
      if (!inserted.rowsAffected) return fail(res, "Name or email taken. Try account recovery.", 409);
      user = { id, email, password: hash };
      if (send) {
        await issue(user, "verify");
        return res.json({ message: "Check your email to verify your account." });
      }
    } else if (action === "login") {
      const [salt, hash] = user?.password.split(":") || [token(), token() + token()];
      if (!crypto.timingSafeEqual(await derive(password, salt), Buffer.from(hash, "hex")) || !user)
        return fail(res, "Incorrect email or password.", 401);
      if (!user.verified || user.banned > Date.now())
        return fail(res, "Verify your email or wait until suspension ends.", 403);
    } else return fail(res, "Unknown action");
    const session = token(),
      maxAge = 30 * 86400000;
    const result = await run(
      `INSERT INTO bc_sessions SELECT ?,id,? FROM bc_users
      WHERE id=? AND password=? AND banned<=? AND verified=1`,
      digest(session),
      Date.now() + maxAge,
      user.id,
      user.password,
      Date.now(),
    );
    if (!result.rowsAffected) return fail(res, "Sign in again.", 401);
    res.cookie("bc_session", session, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge,
    });
    res.json({ ok: true });
  });
  app.get("/api/leaders", async (req, res) =>
    res.json(
      (
        await run(
          "SELECT name,rating,games,bio FROM bc_users WHERE verified=1 AND banned<=? ORDER BY rating DESC,games DESC LIMIT 30",
          Date.now(),
        )
      ).rows,
    ),
  );
  app.use("/api", (req, res, next) => (req.user ? next() : fail(res, "Sign in first.", 401)));
  app.post("/api/profile", async (req, res) => {
    await run(
      "UPDATE bc_users SET bio=? WHERE id=?",
      String(req.body.bio || "")
        .trim()
        .slice(0, 160),
      req.user.id,
    );
    res.json({ ok: true });
  });
  app.post("/api/report", async (req, res) => {
    const target = await one("SELECT id FROM bc_users WHERE name=?", String(req.body.name));
    const reason = String(req.body.reason || "").trim();
    if (!target || target.id === req.user.id || reason.length < 10 || reason.length > 500)
      return fail(res, "Choose another player and give 10–500 characters of detail.");
    await run(
      "INSERT INTO bc_reports(id,reporter,target,reason,created) VALUES(?,?,?,?,?)",
      crypto.randomUUID(),
      req.user.id,
      target.id,
      reason,
      Date.now(),
    );
    res.json({ message: "Report submitted." });
  });
  app.get("/api/reports", async (req, res) => {
    if (!req.user.admin) return fail(res, "Moderator only", 403);
    res.json(
      (
        await run(
          "SELECT r.id,u.name,r.reason FROM bc_reports r JOIN bc_users u ON r.target=u.id WHERE status='open' ORDER BY created LIMIT 50",
        )
      ).rows,
    );
  });
  app.post("/api/review", async (req, res) => {
    if (!req.user.admin) return fail(res, "Moderator only", 403);
    const { id, status } = req.body,
      report = await one("SELECT target FROM bc_reports WHERE id=? AND status='open'", String(id));
    if (
      !report ||
      !["dismissed", "resolved", "suspended"].includes(status) ||
      (status === "suspended" && admins.has(report.target))
    )
      return fail(res, "Invalid decision.");
    await db.batch(
      [
        {
          sql: "UPDATE bc_reports SET status=?, reviewer=? WHERE id=? AND status='open'",
          args: [status, req.user.id, id],
        },
        ...(status === "suspended"
          ? [
              {
                sql: "UPDATE bc_users SET banned=? WHERE id=? AND changes()=1",
                args: [Date.now() + 86400000, report.target],
              },
              { sql: "DELETE FROM bc_sessions WHERE user=? AND changes()=1", args: [report.target] },
            ]
          : []),
      ],
      "write",
    );
    res.json({ ok: true });
  });
  return { identity, run, one };
}
function validPassword(p) {
  return typeof p === "string" && p.length >= 12 && p.length <= 128;
}
module.exports = { schema, accounts, mailer };
