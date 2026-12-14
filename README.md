# Baagh-Chaal

Baagh-Chaal is a traditional Nepali strategy game for two players. Four tigers try to capture five goats. The other player places twenty goats, then moves them to trap all four tigers.

Play against the computer, share a board, or invite a friend with a private link. Sign in to join ranked games, enter tournaments and review your moves after a match.

![Baagh-Chaal dashboard showing a player’s rank, collection and match history](docs/dashboard.png)

[Quick start](#run) · [Dashboard](#player-dashboard) · [Play with a friend](#play-with-a-friend) · [Deployment](#deployment-checklist) · [Testing](#backups-and-testing)

## Run

Install Node.js 22.18 or later, then run from this directory:

```sh
npm ci
npm start
```

Open [the board](http://localhost:3000) or [the dashboard](http://localhost:3000/dashboard). Online play requires the Node server. Local and computer modes can still run without a network connection.

## GitHub Pages

[Play on GitHub Pages](https://damscode444.github.io/Baagh-ChaalDmz/) against the computer or a second player on the same device. Publish the repository root to serve this version. It needs no database or build step.

For accounts, the dashboard, private rooms and ranked games, deploy the [Node application](#deployment-checklist) on a WebSocket-capable host and open its HTTPS URL. Express adds the Socket.IO client when serving the board. GitHub Pages cannot run the API or the game server. Keep database credentials in the server environment.

## Player dashboard

The React and TypeScript app in `dashboard/` uses Vite, Tailwind CSS and Framer Motion. Both `npm start` and `npm run dev` build it before starting Express. For live development run `npm run dashboard:watch` in a second terminal and refresh the browser after changes. Edit the board in the root HTML, JS and CSS files. Run `npm run build` to regenerate the full static site under `public/`.

- Sign in to track progress, search for friends, accept requests, send private invitations and replay saved matches. Friend status refreshes every eight seconds in the foreground. Presence expires after 32 seconds without a heartbeat.
- A completed rated match earns 20 XP plus 10 XP for winning. Every 100 XP advances a level. Five rated games unlock the final variant in each collection category. Equipment changes appearance only.
- Average captures counts tiger games. Played time sums saved match durations. Older matches without a recorded duration contribute to results but add no time.
- Opening the dashboard during a live game keeps the game in its original tab. Return to that tab for a private match. Ranked games can also be resumed from the dashboard.

## Database configuration

Your existing `.env` names `turbo_db_url` and `turbo_db_token` are supported. Standard `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` names also work. Credentials are read only by the server, ignored by Git, and never sent to browsers. See `.env.example` for optional settings. Without a database URL, the server uses `.data/baagh-chaal.db` locally. `DATABASE_URL` overrides the Turso URL, which is useful for local development.

To play without changing a configured remote database, start a new PowerShell session and use this local override. Keep test accounts in a separate database because local registration can skip verification.

```powershell
$env:DATABASE_URL='file:.data/playtest.db'
$env:HOST='127.0.0.1'
npm start
```

Other commands

```sh
npm run db:check
npm test
npm run dev
```

`db:check` verifies the database connection and creates missing application tables. Tests use isolated local databases and never use your `.env` or write test matches to Turso.

Remote database requests honor `HTTPS_PROXY`, `HTTP_PROXY`, and `NO_PROXY` (also their lowercase forms). On Windows, an enabled manual system proxy is detected automatically if no environment proxy is set. This supports connections that work in your browser but otherwise time out in Node. PAC scripts are not evaluated; use `DATABASE_PROXY_URL=http://127.0.0.1:7877` for an explicit proxy, replacing the address with your own. `DATABASE_PROXY_URL=direct` disables all database proxy routing. `DATABASE_USE_SYSTEM_PROXY=false` disables only Windows proxy detection. Local SQLite does not use a proxy. Proxy routing applies only to database traffic.

If startup reports a network failure, check that your proxy is running and run `npm run db:check`. If it reports an occupied port, close the other game server or set `PORT=3001` in `.env`, then open `http://localhost:3001`.

`DATABASE_REQUEST_TIMEOUT_MS` defaults to 5000 and limits each database HTTP request, including reading its response. Slow timeouts are returned rather than repeatedly retried. The browser releases a failed room command and shows a specific error with a Retry button. Before creating or joining, it saves the request ID and a random private recovery token in the tab's `sessionStorage`. Retry, reconnect, or refresh can recover the original seat even if the first reply was lost; reconnect automatically resends an unfinished request. The database stores only the token's hash. Recovery also works after a server restart, subject to room expiry and the reconnect deadline. A private room result completes the browser request when the separate acknowledgement is lost. If a database response is lost after saving, the server checks the stored room before reporting failure.

## Debugging connections and slow rooms

`npm start` prints structured JSON logs to the console and appends them to `.data/server.log`. To watch the file in another PowerShell terminal:

```powershell
Get-Content .\.data\server.log -Tail 50 -Wait
```

Each request has a `trace` value shared by its database logs. Follow `request.received`, `request.started`, `database.started`, `database.completed`, and `request.completed` to see where time is spent. `durationMs` measures operation time; `waitMs` shows queue wait. Requests still pending after three seconds print `request.waiting`. `room.queued` and `room.queue.started` identify contention in a room. Socket connection, transport changes, disconnections, recovered seats, and failures are also logged with safe error codes.

Set `LOG_LEVEL` to `debug`, `info` (default), `warn`, `error`, or `silent`; `LOG_FILE` changes the file path. Logs omit database URLs, auth tokens, seat/recovery tokens, player names, request bodies, SQL values, and raw exception messages. Request IDs appear only as short hashes. The log file is ignored by Git and cannot be accessed through the game server.

## Play with a friend

1. Choose **Online multiplayer** and optionally enter your name.
2. Choose your side and click **Create room**.
3. Copy the invite link or share the eight-character code.
4. Your friend opens the link and clicks **Join**, or enters the code in online mode.
5. Goats go first. The server accepts moves only from the current side's player.

The same browser can use two separate tabs to play both sides: seat credentials live in each tab's `sessionStorage`. Refreshing a tab resumes its seat. Opening a second window with the same saved seat replaces its previous connection.

Undo is available only in local modes. Resigning, leaving an active room, or switching to a local mode gives the opponent the win. After a match, both players can request a rematch; a new game starts with their sides swapped.

In a private room, unexpected disconnections pause play for `RECONNECT_GRACE_MS` (90 seconds by default). A connected opponent wins when that window expires. If both players are offline when an expired deadline is processed, the game ends as an abandoned draw. Saved rooms expire after `ROOM_TTL_MS` of inactivity (24 hours by default); their associated move and match records are removed on expiry. Server restarts restore unexpired rooms and reserve active seats for reconnection.

For two devices on the same Wi-Fi, use the host computer's LAN address, for example `http://192.168.1.20:3000`. Both devices must be able to reach that server and the host's firewall must allow the selected port. Public internet play needs a deployed backend URL reachable by both players.

## Player hub

1. Open **Player hub** and select **Register**. Use a unique 3 to 20 character name with Latin letters, digits or underscores and a 12 to 128 character password. For local development without SMTP, registration signs you in directly and recovery is disabled.
2. With SMTP, follow the verification link within 24 hours, then sign in. **Recover account** resends verification or sends a 30-minute password reset link. A successful reset revokes current sessions. Sessions otherwise last 30 days.
3. To try ranked play on one computer, use two browser profiles with different accounts. Each player chooses **Find ranked game** and keeps the hub open. Closing it cancels the search. A disconnected search expires after 15 seconds. Existing games appear under **Play**.
4. Each side starts with ten minutes. The server starts the clock when it creates the pairing. Time runs during disconnects and server outages. Goats play first. A win, draw or loss changes each player's Elo from a starting rating of 1200 with K = 32. A private game never affects Elo.
5. Open **Watch** or share **Copy spectator link** for a ranked game. A link works without an account. Viewers cannot move. Private rooms reject spectators.
6. **My games** shows the last 20 archived results. Use **Replay** to step through moves. The archive includes games started on this version with at least one signed-in participant. Anonymous private games expire with the room.

### Moderation and tournaments

- In a signed-in browser, open `/api/me` on the owner server and copy the trusted moderator's `user.id`. Set `ADMIN_USER_IDS` to a comma-separated list of these IDs and restart. Display names do not grant privileges.
- Use **Profile & reporting** to edit your bio or report another account by name. A moderator can dismiss a report, resolve it or suspend the account for 24 hours and revoke sessions. Anonymous guest play remains available.
- A moderator creates a tournament in **Tournaments**. Players join or withdraw before the start. Start with 2, 4 or 8 players in registration order. The bracket advances automatically, with sides reversed on a draw. Each game is ranked. Entrants should be present at the start and check **Player hub** for the next pairing after leaving a finished room. Clocks start automatically.

## Architecture

| Component | Responsibility |
| --- | --- |
| `dashboard/` | React pages for profiles, friends, cosmetics, rankings and match replays |
| `server/dashboard.cjs`, `server/friends.cjs` | Player statistics, equipment, friend requests, invitations and presence |
| `js/rules.js`, `js/controller.js` | Shared move validation, outcome checks, action-based local undo |
| `js/ai.js`, `js/ai-worker.js` | Computer search, with a lower-depth fallback if workers are unavailable |
| `js/ui.js`, `css/` | Persistent board nodes, keyboard input, animation, reduced motion and optional sound |
| `js/multiplayer.js`, `js/hub.js` | Socket connection, pending moves, seat recovery, accounts and replay |
| `server/app.cjs`, `server/rooms.cjs` | HTTP, Socket.IO, room queues, clocks and disconnect reconciliation |
| `server/accounts.cjs`, `server/competition.cjs` | Accounts, SMTP, reports, queue and bracket progression |
| `server/store.cjs`, `server/redis.cjs` | libSQL transactions and optional Socket.IO fan-out |

The owner creates `baagh_chaal_rooms`, `baagh_chaal_moves`, `baagh_chaal_matches`, `bc_users`, `bc_sessions`, `bc_links`, `bc_history`, `bc_reports`, `bc_cups`, `bc_friends` and `bc_gear`. There is no automatic import from other account schemas. Back up existing databases before upgrading.

Room operations run in order. The browser previews a legal move immediately, blocks additional input and rolls back on rejection. The server derives the move, checks the room version and stores the updated room, move receipt and match before broadcasting. Duplicate move IDs return the original acknowledgement. The unique game entry in `bc_history` and the `bc_rate` trigger update both ratings in the same transaction. Replays survive room cleanup.

Use `/api/auth/register`, `/api/auth/login`, `/api/auth/verify`, `/api/auth/recover`, `/api/auth/reset` and `/api/auth/logout` with JSON POST bodies. The UI uses an HTTP-only session cookie. Socket events include `room:create`, `room:join`, `room:resume`, `room:seat`, `room:watch`, `room:sync`, `room:leave`, `game:move`, `game:resign` and `game:rematch`. Public snapshots arrive through `room:state` without credentials.

## Deployment checklist

1. Use a persistent Node process with WebSocket support and a durable database. Build with `npm ci --include=dev` and `npm run build`. Keep `public/dashboard/` in the deployment artifact. Start with `node server/index.cjs` if development dependencies are removed after building. The Node server serves root assets and the compiled dashboard. Keep secrets in server environment variables. Use a fresh staging database first.
2. Set `NODE_ENV=production`, `PUBLIC_BASE_URL=https://game.example.com`, `ALLOWED_ORIGINS=https://game.example.com` and the SMTP variables in `.env.example`. Port 465 uses implicit TLS. Production requires STARTTLS on other ports. Use both SMTP credentials or neither for a trusted relay. Check receipt of verification and reset emails through the real provider.
3. Prefer the same HTTPS origin for the site, API and WebSocket endpoint. Preserve Host and forward upgrades. The built-in request limits use the peer IP, so a shared reverse proxy can pool unrelated users under one limit. Set `TRUSTED_PROXY_IPS` to exact direct proxy addresses only when those proxies append the client address to `X-Forwarded-For`. The server reads the final address. Verify the configuration in staging.
4. For a separate static frontend, set the **build process** variable `GAME_ORIGIN` to the bare HTTPS backend origin without a trailing slash. Run `npm run build` and deploy `public/`. Set `ALLOWED_ORIGINS` and `PUBLIC_BASE_URL` to the frontend address. Keep both origins on the same site for SameSite cookies. The default build omits the override. Serve files first, including `/dashboard/assets/`, `/img/` and `/js/`. Rewrite `/dashboard`, `/collection`, `/history`, `/friends`, `/leaderboard`, `/settings`, `/tournaments`, `/watch`, `/profile/:name` and `/replay/:game` to `/dashboard/index.html`. Redirect `/play/:code` to `/?room=:code`.
5. Run exactly **one owner**. The in-memory queue and room decisions belong to that process. To add spectator capacity, configure the same `REDIS_URL`, unique environment-specific `REDIS_PREFIX` and database on the owner and on replicas with `SERVER_ROLE=viewer`. Start the owner first. Route players and all API requests to the owner. Route dedicated spectator links and their Socket.IO connections to viewers, keeping polling connections on the same replica. Redis distributes broadcasts. It provides no writer election or automatic failover here. Stop the owner before replacing it.
6. Probe `/health` for process liveness and `/ready` for database availability, Redis connectivity when enabled and pending disconnect repairs. Restrict `/metrics` at the proxy. Scrape `baagh_command_seconds`, `baagh_rooms` and `baagh_disconnect_backlog` with Prometheus. Alert on repeated readiness failures or a growing backlog. Configure host log rotation for long-running processes. The file logger keeps one previous file at startup when the file reaches 10 MiB.

## Backups and testing

Supply a private `BACKUP_PASSPHRASE` of at least 16 characters to the process. Run `npm run backup` on a schedule and copy the encrypted file from `.data/backups` or `BACKUP_DIR` to separate storage. Keep the passphrase separately. The AES-GCM logical snapshot includes accounts, results, reports, cups and rooms. Sessions and email links are excluded. This tool buffers the full snapshot and restore batch in memory. Use database-native backups as the data grows.

Practice a restore to a separate empty database. For a remote target set `RESTORE_DATABASE_TOKEN` as well. Check the restored accounts, ratings and history before switching the owner.

```powershell
$env:RESTORE_DATABASE_URL='file:.data/restore.db'
npm run restore -- .data/backups/baagh-REPLACE_WITH_TIMESTAMP.enc
```

Run `npm test` for local tests. Set `TEST_REDIS_URL` in the test process to include the optional two-server integration test. Run `npm run load:test` for a loopback test with 10 pairs by default. Set `LOAD_PAIRS` from 1 to 100. The harness uses in-memory storage, disables rate limits and checks creation, join, placement, capture and sync. Run separate staging tests with your proxy, actual database and realistic session durations before sizing a public deployment.
