# Baagh-Chaal engineering and game feel audit

**Scope** — `dams_version`, commit `841bdf3`, Node 22.18.0. Line numbers refer to that checkout. Recommendations and snippets describe proposed changes. The application was left intact.

## 1. Architecture and code audit

The shared game engine is the strongest part. Keep it independent of rendering and network I/O. The immediate release blockers sit between systems, where the browser picks a backend, a socket disappears, or two events compete to finish a game.

| Layer | Current flow | Assessment |
|---|---|---|
| Boot and assets | `index.html:7–8,115–120` loads two stylesheets and six ordered classic scripts. `css/theme.css:11–21` mixes emoji labels with PNG token backgrounds. Express serves root files at `server/app.cjs:25–28`. | All 11 files in `public/` matched their counterparts byte for byte. There is no build step in `package.json` to keep them aligned. The PNGs total 23,983 bytes. The parser-blocking external script is a bigger concern than art size. |
| Rules | `js/rules.js:11–23,71–101` precomputes adjacency and jumps, validates actions and mutates a 25-point state. | Captures are derived from the graph. Four starting tigers, 20 goats, five captures, three occurrences with the same turn after placement. Freeze these as a named ruleset before saving permanent replays. |
| Local and CPU | `js/controller.js:7–20` stores undo snapshots. `js/ai.js:10–55` uses alpha-beta search with reversible moves and branch-specific repetition counts. | Both use the shared rules. The controller resolves a move then `Rules.play` resolves it again. Search independently replicates terminal checks. Keep rules/AI parity tests. |
| Online client | `js/multiplayer.js:33–88,139–174,207–222` stores tab-scoped credentials and lobby intents, previews legal moves and processes replies and pushes. | Good separation of preview and confirmed state. Busy, pending, connected, enabled, credentials, room and preview can disagree. Replace overlapping flags with a named connection phase and a pending command record. |
| Server | `server/index.cjs:5–15` → `server/app.cjs:58–107` → `server/rooms.cjs:54–65,303–335` → `server/store.cjs:77–100`. | Per-socket ordering and per-room serialization protect a single owner. The database batch combines a version check, move receipt and match state. Preserve the commit-before-broadcast rule. |
| Presentation | `js/ui.js:38–49,160–218,286–299` chooses local, preview or confirmed state and writes SVG, buttons, tokens and panels. CSS runs animations. | Rendering is event-driven. There is no continuous simulation loop. Keep idle work close to zero. |

### One online action

```text
click or keyboard → onPointClick → Multiplayer.move → Rules.resolveMove
    ├─ preview board + pending → notify → render immediately
    └─ game:move {roomId, gameId, expectedVersion, moveId, from, to}
         → socket queue → room queue → membership / receipt / version / turn
         → Rules.play on copied room → atomic libSQL batch
         → room:state to members + acknowledgement to sender
         → reconcile once, update status, show confirmed outcome
```

### Bugs and edge cases

| Priority | Finding and trigger | Fix and acceptance check |
|---|---|---|
| P0 | **Local online play targets Render.** `index.html:118` and `js/multiplayer.js:104`, also mirrored in `public/`. The UI fixture at `tests/ui.test.cjs:47–65` starts a local server, yet both browser URLs bypass it. Online tests timed out at line 64. | Default to the page origin. Configure a separate backend only for a split deployment. CI should fail if a local test attempts a public connection. |
| P0 | **A failed disconnect save strands an active room.** `server/app.cjs:103–106`, `server/rooms.cjs:387–425`. I failed one save during a disconnect, restored storage, advanced beyond grace and ran the sweep. The room remained active with both players marked connected. | Track transport loss immediately, freeze moves, retry persistence under the room lock using the original deadline. Reconcile actual socket identity on retry. Verify a returning player never gets disconnected by a delayed retry. |
| P0 | **The wrong player can win after a deadline.** `server/rooms.cjs:285–286,342–351,372–382,404–425`. With a disconnected tiger past grace but before the next sweep, goat resignation was accepted and Tigers won. | Under the same room lock, settle an elapsed deadline before processing resume, leave or resign. Persist exactly one result. Test at deadline minus one millisecond, equality, and plus one millisecond with one or both players offline. |
| P1 | **Lost leave acknowledgement traps the browser.** `server/rooms.cjs:382–384`, `js/multiplayer.js:156–159,184–192`. Suppressing one successful leave reply left a closed room and saved seat. Retrying returned `NOT_IN_ROOM`. Offline mode switching also returned the user to Online. | Clear the matching seat after confirmed departure or a definitive matching left snapshot. On uncertainty, reconnect and reconcile. Offer “Play offline” separately, preserving recovery and explaining the grace period. |
| P1 | **Closed rooms consume the 1,000-room allowance.** `server/rooms.cjs:161–163,216,379–383,412–417`. Creating then leaving an empty lobby kept it in the map as closed. The default TTL is 24 hours. | Evict closed rooms from active capacity after commit. Keep any required history or tombstones separately. Verify 1,000 closed rooms do not block creation. |
| P1 | **Winning animation is covered.** `js/ui.js:216–218,286–298`. In a seeded fifth-capture scenario the modal was already visible about 35 ms into a 420 ms hop. A preview has no winner and confirmation has the same move number. Later renders also clear the timer. | Bind the visual effect to a stable action key and wait for both its completion and a confirmed result. Cancel on reset/rematch. Test fast confirmation, a slow one, rejection and reduced motion. |
| P1 | **Invite and last-move cues mislead.** `js/ui.js:282–283,336–339` preserves “Invite copied” into a second room. `css/style.css:92–104` paints the destination marker beneath an opaque token. At 390 px the marker was ~20 px across under a ~40 px token. | Reset the copy label and fallback on room change and restore the label after feedback. Draw the destination halo on the piece, outside its rim. |
| P2 | **Abandoned games get conflicting explanations.** `js/ui.js:21,135,228–233` always calls the status draw a repetition even when the popup says both players disconnected. | Derive both labels from `game.resultReason`. Add a test for each terminal reason. This finding follows directly from the branches. |

### Costs and scaling risks

- **Redundant work.** I counted five calls to `render()` for one local client's online placement. The signature at `js/ui.js:189–194` prevents some DOM replacements, but all 25 points and every SVG line are formatted before the check. The click, preview, broadcast, reply and cleanup each drive updates. `room:joined` also has two consumers at `js/multiplayer.js:82–87,115–117`. Reconcile duplicate versions while still completing private credential and pending operations.
- **Frame budget.** Headless desktop Chrome, 11 runs per position and level, median/max search time in ms. For the opening goat move, Medium 0.7/2.7 and Hard 12.5/17.3. For the tiger reply after a center placement, Medium 0.3/0.6 and Hard 12.8/13.7. These are search timings only. The 600 ms timer at `js/ui.js:99–109` delays synchronous work and cannot keep frames responsive while it executes. Measure midgame and low-end hardware before assigning an FPS guarantee.
- **History growth.** `js/controller.js:9,15` serializes every state including an expanding repetition dictionary, then parses snapshots to read turns. With many distinct positions, accumulated history can grow quadratically. Store a turn plus action and previous count, with a checkpoint every 16 plies. Restore by replaying from the nearest checkpoint. Never discard counts needed for adjudication.
- **Server growth.** `server/rooms.cjs:67–81,131–144,404–417` restores and rewrites every live room serially, scans rooms for lobby request IDs, and scans sockets for each expiry. `server/store.cjs:79–95` writes the room and match state on presence changes too. Index request IDs, page restores, separate transient presence and skip unchanged match writes. The receipt and attempt maps already have 1,024-entry limits. No heap leak was proven.

## 2. Backend review

This is a guest-room service. The current tree has no login/register API, verified accounts, public queue, ratings, ranked clocks, spectator role, tournaments or shared adapter. The 90-second reconnect grace is a disconnect policy. It does not limit thinking time. Verify the intended branch before planning feature recovery.

**Keep** the Socket.IO command surface for time-sensitive moves, private seat tokens, hashed credentials, explicit public snapshots, version checks, durable move receipts, scoped database transport and structured timing logs. `server/store.cjs:82–99` protects stale writes, and `tests/store.test.cjs` exercises rollback. The client emits a fresh move ID on each new attempt. A durable receipt can only deduplicate a retry that reuses the original ID.

**Change the boundaries in this order.** These are integration sketches. Helper names show the contracts to add.

### A. Make environment selection explicit

For Node serving the page, I verified this two-line change in an isolated copy.

```html
<script src="/socket.io/socket.io.js"></script>
```

```js
socket = io({ autoConnect: false, reconnection: true,
  transports: ["websocket", "polling"], tryAllTransports: true });
```

For separately hosted static files, bundle a pinned Socket.IO client and inject a configured HTTPS origin at build time. A static host may have no `/socket.io/` route. Keep the origin in a single trusted configuration and set the backend's `ALLOWED_ORIGINS` to the exact frontend origins. Load multiplayer on demand so local CPU mode starts if the network is slow. Generate the static output from one source. In CI, launch on an ephemeral port, disable external networking for browser tests, and assert the fixture's room count after creation.

### B. Give every room one decision path

```js
// Inside the existing exclusive(code, ...) callback. Do not acquire it twice.
const saved = this.get(code);
const now = this.now();
const expired = saved.status === "paused" && saved.players.some(p =>
  !p.connected && p.disconnectDeadline != null && p.disconnectDeadline <= now);
if (expired) {
  const next = structuredClone(saved);
  const online = next.players.find(p => p.connected && !p.left);
  this.finish(next, !online ? "Draw" : online.side === "goat" ? "Goats" : "Tigers",
    online ? "disconnect" : "abandoned");
  await this.commit(next, saved.version);
}
// Re-read, then authorize and interpret the original command against the new state.
```

Extract the above as a shared transition. Use it in the sweep and before mutating commands, including lobby recovery. Keep receipt lookup for already-accepted moves. For disconnects, record `{code, playerId, socketId, lostAt}` immediately. Block new moves while the loss remains unresolved. Retry with bounded backoff, compare the saved socket ID, and discard stale work when the seat has been rebound. Calculate the deadline from `lostAt + graceMs`. A retry must never extend grace. Alarm on repeated failures and expose degraded readiness. Reconcile process crashes using durable presence timestamps if exact deadlines across outages matter.

For a lost leave reply, match the original room **and** player before resetting. A generic error from an unrelated operation must never erase a newer seat.

```js
const code = state.room?.code, id = state.playerId;
const response = await command("room:leave", { roomId: code });
const sameSeat = state.room?.code === code && state.playerId === id;
const confirmedLeft = sameSeat && state.room.players.some(p => p.id === id && p.left);
if (sameSeat && (response?.ok || confirmedLeft)) clearSeatAndReturnToLobby();
else await reconcileDeparture(code, id); // re-authenticate if the socket changed
```

Keep a server-side leave receipt for requests whose snapshot and reply were both lost. For offline mode, keep the seat isolated and resumable until the server resolves it. Confirm a voluntary forfeit before changing mode during active play.

### C. Harden operations and measure latency

- **Readiness.** `server/app.cjs:25` reports database ready unconditionally. Keep a cheap liveness endpoint and add a short-timeout, cached readiness probe. Return 503 on failed database reads, stale probes or a stuck disconnect backlog. Separate schema initialization from probes.
- **Admission.** `server/app.cjs:49–83` creates timers, log entries and chained promises before rate limiting. Apply admission before enqueueing, cap outstanding work per socket and test proxy address handling. The current peer IP can represent many players behind a reverse proxy. Only trust forwarded addresses from a configured proxy.
- **Latency and failures.** `server/config.cjs:27` allows 5 s per DB request. A save plus recovery read and receipt lookup can exceed the client's 12 s at `js/multiplayer.js:85`. Use one operation deadline, reserve a reconciliation budget and retain the original move ID until resolved. Sync before allowing another action. Separate validation, transient database errors and programming faults. `server/app.cjs:89–96` currently labels most unknown exceptions as database problems.
- **Logging and privacy.** `server/logging.cjs:6–7,17,30–31` allows raw room codes and appends continuously without rotating or observing stream backpressure. A room code can claim an open seat. Hash codes with a server-side keyed digest for correlation. Keep trace IDs, discard secrets and set log retention. Only output public game fields explicitly in `server/rooms.cjs:10–18` so new private fields cannot leak through the rest spread.
- **Metrics.** Use `prom-client` histograms for queue wait, DB save and end-to-end acknowledgement time. Count rejected moves by reason, disconnect retries, expired rooms and successful resumes. Avoid room/player labels. Start with a staging run of 10, 50 and 100 simultaneous pairs with separate clients, then inject delayed writes and reconnects. Assert equal final versions, no double results and bounded queue depth. Compare percentiles by region before selecting hosting.
- **Storage.** `server/store.cjs:51–56,101–106` deletes matches and moves with expired rooms. For replay or ranking, archive immutable games keyed by game ID with ruleset, participants, move number, actions and result, independent of transient seats. Add indexes on both child `room_code` columns. Practice a restore to an isolated database before public rollout.

```js
// At socket ingress, before allocating a queue entry or a slow timer.
if (queueDepth >= 8 || !withinLimit(socket, event)) {
  if (typeof ack === "function") ack({ ok: false, error: "RATE_LIMITED" });
  return;
}
// Remove the second rate-limit check inside the queue. Tune 8 from staging data.
```

```sql
CREATE INDEX IF NOT EXISTS moves_room_idx ON baagh_chaal_moves(room_code);
CREATE INDEX IF NOT EXISTS matches_room_idx ON baagh_chaal_matches(room_code);
```

### D. Scale safely

Keep one owner process initially. Starting a second process currently marks every restored player offline and writes the result back. A broadcast adapter alone cannot fix that. Route each room to a single owner or acquire a renewable ownership lease with a monotonically increasing epoch. Include that epoch in conditional writes so an old owner cannot overwrite a new one. Move presence to expiring shared records. Add the Socket.IO Redis adapter for cross-instance broadcasts, with affinity if keeping polling. Test mid-move owner failure before enabling multiple writers.

For a chess-style platform, use HTTP endpoints for accounts, profiles and history. Keep match commands on sockets. Link a verified account to a seat on the server. For rankings, insert a unique result by game ID and update both ratings inside one transaction only when that insert succeeds. Keep guest invites separate from opted-in public matches.

## 3. Frontend review

**Keep** the 25 native buttons, arrow-key navigation, live status, focus restoration, dialog keyboard handling and reduced-motion support in `js/ui.js:176–177,193,305–317,340–347` and `css/style.css:161–165`. A DOM/SVG board is a good fit. A canvas rewrite would require rebuilding controls and accessibility.

### Measured layout issues

| Chrome viewport | Board width | Observed issue |
|---|---:|---|
| 390 × 844 | 374 px | Invite Join starts at y=874 px. The board occupies the first screen before a seat is assigned. |
| 759 → 760 × 1024 | 640 → 420 px | Adding a controls column costs 220 px of board width. |
| 1099 → 1100 × 900 | 640 → 444 px | Adding rules costs another 196 px. The rules auto-open check is strictly greater than 1100 and runs only at boot. |
| 1440 × 900 | 640 px | Mode has 123 px of inner width. Even “vs Computer” is clipped. Rules dominate the left side. |

No horizontal document overflow appeared at these widths. The problem is how space is allocated. Replace the breakpoints in `css/style.css:15–32`. With 24 px total page padding, two columns need 980 px for a 640 px board, 300 px controls and 16 px gap. Three need 1296 px. Adapt for available height. Put the invite form first when joining, collapse rules by default, and keep the board and turn visible once play starts.

```css
/* Replace the current 760 and 1100 px layout overrides. */
.settings > label:first-child { grid-column: 1 / -1; }
.stage, #gamePanel, .settings > label { min-width: 0; }
select, input { min-width: 0; font-size: 16px; }
@media (min-width: 980px) {
  .layout { grid-template-columns: minmax(0, 1fr) 300px;
            grid-template-areas: "stage game" "about about"; }
}
@media (min-width: 1296px) {
  .layout { grid-template-columns: 300px minmax(0, 1fr) 300px;
            grid-template-areas: "about stage game"; }
}
```

For an invited player, show **Join room ABCD2345** and a name field first in DOM order. Hide competing creation controls until “Create a different room” is chosen. Focus the name field on deliberate navigation and move focus to the board after joining. Keep “Resign” away from “Copy invite”. Show the opponent's reconnect deadline, accounting for server time. Replace proxy/npm error text in `js/multiplayer.js:28,148,152,182` with player-facing recovery instructions.

### Visual direction

Make the playing surface the brightest element. Retain the warm wood palette, darken the surrounding table, simplify secondary panels, and repeat the same tiger/goat artwork in the turn indicator. Replace OS-dependent emoji in the title with a small geometric board mark. Use one locally hosted display face such as Noto Serif Devanagari for an optional Nepali title and a system sans for controls. Use 28–34 px titles, 18 px turn text, 16 px controls, 13–14 px labels, tabular scores and a 4/8/12/16/24 px spacing scale. Reserve ornament for corners outside the playable grid.

- White text on `#d9620b` and hover `#f07818` measures 3.68:1 and 2.84:1. White on `#9e410d` and `#80320d` measures 6.53:1 and 8.82:1. Green connection text on cream is 3.60:1. Darken it and use a two-tone focus ring.
- Current legal and capture targets differ mostly by red/green. Add a solid step dot and a hollow diamond for jumps. Keep the ARIA labels. Update `index.html:82–83` to mention the shapes. Use a visible origin ring and an outer destination halo. In the next patch, pass a last-destination class to the piece at `js/ui.js:180`.
- Reserve a stable status height. Let short confirmations pass without flashing “Confirming” or repeatedly rewriting the live region. Show a persistent textual state for longer waits. Give “Copy invite” a temporary checkmark and reset it when the code changes.

```css
:root { --button-bg: #9e410d; --button-hover-bg: #80320d;
        --win-color: #14613c; --last-move-ring: #1c4965; }
.point.capture::before { rotate: 45deg; border-radius: 2px;
  background: transparent; border: 3px solid #84291d; }
.piece.last-destination { outline: 3px solid var(--last-move-ring);
  outline-offset: 4px; }
```

### Code organization

Keep vanilla JS and CSS. Split UI into a persistent board view, lobby view, result dialog and effects coordinator. Let one presenter select state and translate reason codes. Adopt ES modules with Vite or a tiny static build only when consolidating the two frontend trees. Keep a single engine package usable by the server and worker. Use Playwright for real viewport, offline and keyboard checks, axe-core for repeatable accessibility scans, and keep the existing Node/jsdom tests for fast state checks.

```js
// Prioritize cheap, deterministic board work. Mount lines and buttons once.
const shown = state.preview?.game ?? state.room?.game ?? localMatch.game;
boardView.patch(shown, { selected, canPlay: canPlay(), focusPoint });
const status = statusText(resultForMe());
if ($("status").textContent !== status) $("status").textContent = status;
```

Update point classes, tab order and accessible labels in place. Reuse token elements for moves. Group layout reads, then writes. In the existing renderer, the immediate small improvement is moving the signature check above the board-building loop and only skipping board work, never panel or focus updates.

## 4. Professional game feel

Use the rhythm of placing carved pieces on a tabletop. Strongest feedback belongs to a decisive capture or trap. The existing 1.9× drop, spinning goat, perpetual pulse and 1.35× counter bump pull attention in several directions. Current timings are in `css/theme.css:73–81` and keyframes in `css/style.css:121–139`.

| Trigger | Visual and sound | Target time and easing |
|---|---|---|
| Pointer down or key activation | Compress the token to .97, then lift the selected token to 1.06. Keep move commitment on click, preserving cancellation and keyboard support. | 55 ms down, 100 ms release, ease-out |
| Selection | Reveal legal dots and jump diamonds together. Keep them steady afterward. | 100 ms opacity and scale, cubic-bezier(.2,.8,.2,1) |
| Goat placement | Settle from 1.12 through .97 to 1 with a small wood tap. | 165 ms, ease-out, compression at 75% |
| Normal move | Translate one intersection, keep a faint source mark. | 180 ms, cubic-bezier(.22,.75,.2,1) |
| Capture | Tiger rises 0.15 grid steps, peaks at the jumped goat, lands on the destination. Fade the goat from midpoint. | 300 ms hop, 120 ms fade starting at 140 ms, ease-in-out |
| Confirmed impact | One lower wood knock, four short dust flecks and a 1.08× score bump. Optional 1–2 px board-only shake, never on ordinary moves. | 70 ms shake, 160 ms bump, 180–230 ms dust, ease-out |
| Rejected preview | Restore confirmed piece, keep reason visible. No capture sound, score celebration or shake. | 110 ms return, ease-out |
| Confirmed finish | Mark the trapped tigers or fifth capture. Bring in the result after movement ends. A short two-note cue, muted on restored games. | 100 ms reading beat, then 180 ms opacity and 0.98 → 1 scale |

### Replace animated positioning

The current slide and hop animate `left/top`. Anchor the element at its destination and animate an inverse offset to zero using the Web Animations API. Keep centering on the parent, with an inner sprite for motion so selection and movement do not overwrite one another. Cache grid spacing via ResizeObserver. Cancel the old animation on superseding state and remove temporary captured pieces.

```js
function moveSprite(sprite, from, to, step, capture) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches)
    return Promise.resolve();
  const dx = (from % 5 - to % 5) * step;
  const dy = (Math.floor(from / 5) - Math.floor(to / 5)) * step;
  const frames = [{ transform: `translate(${dx}px,${dy}px)` }];
  if (capture) frames.push({ offset: .5,
    transform: `translate(${dx / 2}px,${dy / 2 - .15 * step}px) scale(1.10)` });
  frames.push({ transform: "translate(0,0)" });
  return sprite.animate(frames, {
    duration: capture ? 300 : 180,
    easing: capture ? "ease-in-out" : "cubic-bezier(.22,.75,.2,1)"
  }).finished;
}
```

Use this for moves with a non-null origin. Placements get the separate drop above. A cancelled animation rejects its completion promise. Treat cancellation as a reason to skip old effects. Replace the forced `offsetWidth` read at `js/ui.js:210` with `tile.animate(...)`. Avoid animating large shadows.

### Coordinate confirmation, motion and audio

```js
// A single coordinator owns the current effect and the last confirmed key.
async function onConfirmed(snapshot) {
  const key = [snapshot.gameId, snapshot.moveNumber,
    snapshot.game.resultReason ?? "play"].join("/");
  if (key === lastConfirmedKey) return;
  lastConfirmedKey = key;
  const run = currentRun; // changed on new move, rollback, or match switch
  try { await run?.finished; } catch { return; }
  if (run !== currentRun || lastConfirmedKey !== key) return;
  if (run?.isMove && run.gameId === snapshot.gameId && run.moveNumber === snapshot.moveNumber
      && !["resignation", "disconnect", "abandoned"].includes(snapshot.game.resultReason))
    playConfirmedImpactIfNew(snapshot);
  if (snapshot.game.winner) presentResultOnce(snapshot);
}
```

Create the run on local move, preview or first remote move. For a matching preview, attach confirmation to that run. Compare game ID, move number and action. Seed the last key silently on initial load or sync. Show an already-finished board without replaying audio. Distinguish non-move results from actual moves so resignation cannot repeat the previous capture. Play a soft selection tick on input if enabled. Create/unlock AudioContext on user gesture, decode short clips once, use a master gain and persist mute. Suppress shake and particles under reduced motion. Never rely on sound alone.

### Smoothness targets

- Aim for first visible feedback by the next frame. At 60 Hz the whole frame is 16.7 ms. Budget under 4 ms for board JS on the target phone, leaving room for layout and paint. Profile selection, repeated captures, CPU responses and reconnect under CPU slowdown, then on a real phone.
- Use CSS or Web Animations for fixed-duration effects. For particles only, compute `progress = Math.min(1, (now - start) / duration)` from the animation frame timestamp. For a velocity simulation use `dt = Math.min(0.032, (now - previous) / 1000)` and integrate in seconds. Interpolate between intersections visually. Game rules advance exactly once per action. Stop scheduling frames when the last effect ends.
- Keep the initial board playable while online dependencies load. Decode the goat image before its first placement and preload both small sprites if the waterfall shows a delay. Set explicit cache lifetimes on fingerprinted assets and revalidate the HTML. Avoid a full loading screen.
- Send CPU search to a dedicated Worker. Start when the turn changes and overlap it with the player's landing animation. Use a short intentional wait of about 220–350 ms if the search returns early. Terminate old work on reset or mode change and ignore stale answers. Keep the current search as a fallback at a lower depth on worker failure.

```js
// Classic /js/ai-worker.js using today's script exports
importScripts("rules.js", "ai.js");
onmessage = ({data: {id, game, depth}}) =>
  postMessage({ id, move: AI.chooseMove(game, game.turn, depth) });

// Main thread, in the CPU controller
const id = ++generation;
worker.onmessage = ({data}) => {
  if (data.id !== generation || !isComputerTurn()) return;
  thinking = false;
  if (data.move) playMove(data.move);
  render();
};
worker.postMessage({id, game, depth: Number($("level").value)});
```

Set `thinking` before dispatch. Reuse the worker during a match. Keep stale checks on any additional presentation timer. If higher levels become necessary, use iterative deepening with a time budget and include repetition context in cached evaluations.

## 5. Prioritized action plan

Effort is in focused developer days for one experienced engineer including feature tests. Numbers are planning ranges. Infrastructure provisioning, original art, translations and independent production validation are additional. Dependencies follow the order below.

| Rank | Work and implementation sketch | Effort | Impact and acceptance gate |
|---|---|---:|---|
| Critical 1 | Fix the two origins and produce one deployable frontend from one source (§2A). | 0.5–1.5 d | Very high. All 64 tests run offline from Render. Two real browsers can create, join, refresh and rematch. A split-host build reaches only its configured backend. |
| Critical 2 | Reconcile failed disconnect writes and settle deadlines inside the room queue (§2B). | 2–4 d | Very high. Fault injection recovers automatically, a stale retry cannot detach a resumed seat, and every ordering yields one correct result. |
| Critical 3 | Reconcile ambiguous leave, allow offline play with a saved seat, confirm forfeits and reset stale invite UI (§2B, §3). | 1–2 d | High. Drop the first leave reply and verify the lobby recovers. Open a new room and verify the copy button reflects its URL. |
| Critical 4 | Separate closed-room retention, remove full scans, bound ingress, add readiness and log retention (§2C). | 2–4 d | High. Old lobbies cannot exhaust capacity, simulated database failures reach readiness, and backlog stays bounded under load. |
| High 5 | Move invite ahead of the board, revise breakpoints, increase contrast and distinguish target shapes (§3). | 1–2 d | High. Join visible at 390 × 844, no clipped Mode at 1440, keyboard-only capture and rematch work. |
| High 6 | Mount the board once, patch changes and coordinate acknowledged effects (§3–4). | 2–4 d | High. No point replacement on selection, one animation per action, no early popup, no victory cue on rollback. |
| High 7 | Move Hard CPU to a worker and profile long games (§4). | 1–2 d | High on phones. No search on the UI thread, no stale move after reset. Check frame traces on target hardware. |
| High 8 | Add opt-in audio, capture impact and reduced-motion equivalents (§4). | 1–2 d | Medium. Reconnect and duplicate replies stay silent. Mute persists and motion can be skipped. |
| Later 9 | Add review and replay. Store an ordered move sequence per game, replay through the versioned rules engine, verify final state before publishing. | 3–5 d | Medium. Rematches and expiry cannot erase an archived game. |
| Later 10 | Build durable accounts and public play in stages, if absent on the intended release branch. | 15–30+ d | High for the platform. Verify account recovery, private-room boundaries, spectator permissions and moderation before public matching. |
| Later 11 | Introduce room ownership and distributed broadcasts only when measured load calls for them (§2D). | 5–10+ d | Capacity-dependent. Kill one owner mid-move and prove no duplicate moves, forfeits or ratings. |

### Platform sequence after reliable invites

```text
Verified account → bind server-side seat → save history independent of room TTL
Public opt-in queue → atomically claim two distinct eligible accounts → create room
Watch permission → sanitized snapshot channel → no seat or command authority
Ranked clock → debit server elapsed time under the same lock before any move
Final result → unique game ledger entry + both rating updates in one transaction
Reports → moderator decision log → tournament bracket consumes finalized results
```

For replays, add a unique `(game_id, ply)` rather than inferring order from timestamps. A new archive can use `actions.reduce((g, action) => { Rules.play(g, action); return g; }, Rules.newGame())` for board moves. Record resignation and disconnection as separate terminal events. Keep account email verification and recovery outside the hot move path. Spectator access must be explicit for private games. Tournament development and public operations are separate projects beyond the platform estimate.

### Verification scope

- The 57 non-UI tests passed from the original checkout. The original UI path timed out waiting for the local lobby. A test-name filter did not exclude the online UI cases as intended, so the original page attempted its configured external connection. I did not run a hosted load test.
- An isolated temporary copy changed exactly two lines, the client script URL and socket initialization. All 64 tests passed there, including four online UI tests. The checkout still contains the original URLs. Browser checks used that local copy, headless Chrome, isolated browser contexts and in-memory libSQL.
- Disconnect and deadline checks used a local server, simulated time and a failed write. The leave check suppressed a single server acknowledgement. The terminal animation check seeded a near-win state to isolate the timing. The measurements are local samples. No physical phone profiling, production Turso latency, multi-node failover or sustained capacity testing was performed.
