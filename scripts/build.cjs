// Root files are the editable source. Keep the static deploy tree reproducible.
const fs = require("node:fs");
const path = require("node:path");
const origin = process.env.GAME_ORIGIN;
if (origin && new URL(origin).origin !== origin)
  throw Error("GAME_ORIGIN should be a bare origin without a trailing slash");
fs.mkdirSync("public", { recursive: true });
for (const folder of ["js", "css", "img"])
  fs.cpSync(folder, path.join("public", folder), { recursive: true });
let html = fs.readFileSync("index.html", "utf8");
if (origin) {
  html = html
    .replace("<!-- game-server -->", '<script src="' + origin + '/socket.io/socket.io.js"></script>')
    .replace(
      '<script src="js/multiplayer.js">',
      "<script>window.GAME_ORIGIN=" + JSON.stringify(origin) + '</script>\n<script src="js/multiplayer.js">',
    );
}
fs.writeFileSync("public/index.html", html);
