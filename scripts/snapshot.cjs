const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { RoomStore } = require("../server/store.cjs");
const { loadConfig } = require("../server/config.cjs");
const { schema } = require("../server/accounts.cjs");
const tables = [
  "bc_users",
  "bc_reports",
  "bc_cups",
  "bc_history",
  "baagh_chaal_rooms",
  "baagh_chaal_matches",
  "baagh_chaal_moves",
  "bc_gear",
  "bc_friends",
];
const header = Buffer.from("BAAGH1");
async function snapshot(db, passphrase) {
  const result = await db.batch(
    tables.map((table) => "SELECT * FROM " + table),
    "read",
  );
  const data = result.map(({ columns, rows }) => ({ columns, rows: rows.map((r) => Array.from(r)) }));
  const salt = crypto.randomBytes(16),
    iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", crypto.scryptSync(passphrase, salt, 32), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
  return Buffer.concat([header, salt, iv, cipher.getAuthTag(), body]);
}
async function restore(store, passphrase, buffer) {
  if (!buffer.subarray(0, 6).equals(header)) throw Error("Invalid backup format");
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    crypto.scryptSync(passphrase, buffer.subarray(6, 22), 32),
    buffer.subarray(22, 34),
  );
  decipher.setAuthTag(buffer.subarray(34, 50));
  const data = JSON.parse(Buffer.concat([decipher.update(buffer.subarray(50)), decipher.final()]));
  const db = store.client;
  const existing = await db.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
  );
  if (existing.rows.length) throw Error("Restore requires a new, empty database");
  await store.init();
  const statements = ["DROP TRIGGER bc_rate"];
  if(data.length<7||data.length>tables.length)throw Error("Incompatible backup");
  tables.slice(0,data.length).forEach((table, i) => {
    const { columns, rows } = data[i];
    if (!columns.every((c) => /^[a-z_]+$/.test(c))) throw Error("Invalid backup column");
    for (const args of rows)
      statements.push({
        sql:
          "INSERT INTO " +
          table +
          "(" +
          columns.join(",") +
          ") VALUES(" +
          columns.map(() => "?").join(",") +
          ")",
        args,
      });
  });
  // Stored user ratings already include every archived result.
  statements.push(schema.find((s) => s.startsWith("CREATE TRIGGER")));
  await db.batch(statements, "write");
}
async function main() {
  const { database } = loadConfig(),
    env = process.env,
    pass = env.BACKUP_PASSPHRASE;
  if (!pass || pass.length < 16) throw Error("Set BACKUP_PASSPHRASE to at least 16 characters");
  const restoring = process.argv[2] === "restore";
  if (restoring) {
    if (!env.RESTORE_DATABASE_URL || env.RESTORE_DATABASE_URL === database.url || !process.argv[3])
      throw Error("Choose a separate RESTORE_DATABASE_URL and provide the backup filename");
    database.url = env.RESTORE_DATABASE_URL;
    database.authToken = env.RESTORE_DATABASE_TOKEN;
  }
  const store = new RoomStore(database);
  try {
    if (restoring) {
      await restore(store, pass, fs.readFileSync(process.argv[3]));
      console.log("Restored into empty target.");
    } else {
      const directory = path.resolve(env.BACKUP_DIR || ".data/backups");
      fs.mkdirSync(directory, { recursive: true });
      const filename = path.join(directory, "baagh-" + Date.now() + ".enc");
      fs.writeFileSync(filename, await snapshot(store.client, pass), { flag: "wx", mode: 0o600 });
      console.log("Encrypted snapshot saved", filename);
    }
  } finally {
    await store.close();
  }
}
if (require.main === module)
  main().catch((e) => {
    console.error(
      e.code ||
        (e.message.startsWith("Set ") ||
        e.message.startsWith("Choose ") ||
        e.message.startsWith("Restore requires")
          ? e.message
          : "Snapshot failed. Check configuration and passphrase."),
    );
    process.exitCode = 1;
  });
module.exports = { snapshot, restore };
