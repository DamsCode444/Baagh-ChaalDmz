// ui.js: everything you SEE and CLICK.
// It never decides rules (that's rules.js) and never picks colours/icons (that's theme.css).

// ---- the wording shown to players (edit freely) ----
// (ic) is the tiger or goat icon from theme.css.
const WORDS = {
  placeGoat: "place a goat",
  moveGoat:  "move a goat",
  moveTiger: "move a tiger",

  // vs Computer: the messages speak to YOU
  yourTurn: (ic, action) => `Your turn · ${action}`,
  thinking: ic => `Computer is thinking…`,
  youWin:   ic => `You (${ic}) win!`,
  youLose:  ic => `You (${ic}) lose`,

  // 2 players: neutral wording
  turn2p: (ic, side, action) => `${side}: ${action}`,
  win: who => `${who} win!`,

  draw: "Draw: same position repeated",
  over: {
    draw:    "The same position happened too many times.",
    trapped: "All the tigers are trapped.",
    captured:"Enough goats were captured.",
    stuck:   "The goats have no legal moves."
  }
};

// ---- small helpers ----
const $ = id => document.getElementById(id);
const cssVar = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim().replace(/^["']|["']$/g, "");
const icon = side => cssVar(`--${side}-icon`) || side;       // icons come from theme.css


// ---- what the screen remembers (the game itself lives in `game`) ----
const localMatch = new GameController.LocalMatch();
let game, selected = null, thinking = false, popupClosed = false;
let animate = null;      // the move to animate on the NEXT render (set right after a move, then cleared)

let computerTimer = null, generation = 0, focusPoint = 12, returnFocus = null, boardSignature = null;
let previousMode = $("mode").value, seenGameId = null, seenMoveNumber = 0;

const vsComputer     = () => $("mode").value === "cpu";
const isOnline       = () => $("mode").value === "online";
const computerSide   = () => $("mySide").value === "goat" ? "tiger" : "goat";
const isComputerTurn = () => !game.winner && vsComputer() && game.turn === computerSide();
const roomOperationText = () => ({ "room:create": "Creating room…", "room:join": "Joining room…",
  "room:resume": "Reconnecting to room…", "game:rematch": "Preparing rematch…" }[Multiplayer.state.operation] || "Updating room…");

function newGame() {
  if (isOnline()) {
    if (Multiplayer.state.room?.status === "finished") Multiplayer.rematch();
    else $("createRoom").focus();
    return;
  }
  resetLocal();
}

function resetLocal() {
  clearTimeout(computerTimer); computerTimer = null; generation++; thinking = false; cpuWorker?.terminate(); cpuWorker = null;
  clearEffect(); animate = null;
  game = localMatch.reset();
  selected = null; popupClosed = false; seenGameId = null; seenMoveNumber = 0;
  render();
  maybeComputerMove();
}

// Make a move for whoever's turn it is (human or computer). Local games retain actions for undo.
function playMove(m) {
  if (isOnline()) { selected = null; Multiplayer.move(m.from, m.to); return; }
  m = localMatch.play(m);
  selected = null;
  animate = m;                       // tell render() to animate this move
}

function onPointClick(p) {
  focusPoint = p;
  if (!canPlay()) return;
  const piece = game.board[p];

  if (game.turn === "goat" && game.goatsInHand > 0) {           // placement phase
    if (piece === null) playMove({ from: null, to: p, over: null });
  } else if (piece === game.turn) {                             // pick (or un-pick) one of your pieces
    selected = selected === p ? null : p;
  } else if (selected !== null) {                               // move it
    const m = Rules.movesFrom(game, selected).find(mv => mv.to === p);
    if (m) playMove(m);
  }
  render();
  maybeComputerMove();
}

let cpuWorker;
function maybeComputerMove() {
  if (!isComputerTurn() || thinking) return;
  thinking = true;
  const id = generation, depth = Number($("level").value);
  const workerAvailable = typeof Worker === "function";
  const due = performance.now() + (workerAvailable ? 310 : 600);
  function ready(move) {
    if (id !== generation) return;
    computerTimer = setTimeout(() => {
      if (id !== generation) return;
      thinking = false;
      if (isComputerTurn() && move) playMove(move);
      render();
    }, Math.max(0, due - performance.now()));
  }
  function fallback() {
    if (id === generation) ready(AI.chooseMove(game, game.turn, Math.min(2, depth)));
  }
  if (!workerAvailable) return fallback();
  try {
    cpuWorker ||= new Worker("js/ai-worker.js");
    cpuWorker.onmessage = ({data}) => { if (data.id === generation) ready(data.move); };
    const worker=cpuWorker;
    worker.onerror = () => {
      if (worker!==cpuWorker || id!==generation) return;
      worker.terminate(); cpuWorker = null; fallback();
    };
    cpuWorker.postMessage({id, game, depth});
  } catch { fallback(); }
}

// Undo goes back to a snapshot where it's YOUR turn (so against the computer it undoes both moves).
function findUndoIndex() {
  if (isOnline() || thinking || isComputerTurn()) return -1;
  return localMatch.undoIndex(vsComputer() ? computerSide() : null);
}
function undo() {
  const i = findUndoIndex();
  if (i < 0) return;
  clearEffect(); game = localMatch.undo(i);
  selected = null; popupClosed = false;
  render();
}

// How did the game end for the person at the screen? "win", "lose" or "draw" (null while playing).
function resultForMe() {
  if (!game.winner) return null;
  if (game.winner === "Draw") return "draw";
  if ((!vsComputer() && !isOnline()) || Multiplayer.state.side==="spectator") return "win";
  return (game.winner === "Tigers" ? "tiger" : "goat") === (isOnline() ? Multiplayer.state.side : $("mySide").value) ? "win" : "lose";
}

function statusText(result) {
  const vs = vsComputer() || isOnline(), me = isOnline() ? Multiplayer.state.side : $("mySide").value;
  if (result === "draw") return game.resultReason === "abandoned" ? "Draw - Both players disconnected" : WORDS.draw;
  if (isOnline() && me==="spectator") return result ? WORDS.win(game.winner) : "Watching - "+game.turn+" to play";
  if (result) return !vs ? WORDS.win(game.winner) : (result === "win" ? WORDS.youWin : WORDS.youLose)(icon(me));
  if (isOnline()) {
    const state = Multiplayer.state;
    if (!state.room) return state.busy ? roomOperationText() : "Create or join an online room";
    if (!state.connected) return "Connection lost — reconnecting";
    if (state.busy) return roomOperationText();
    if (state.room.status === "waiting") return "Waiting for your friend to join";
    if (state.room.status === "paused") return "Match paused — waiting for reconnection";
    if (state.room.status === "closed") return "Room closed";
    if (state.pending) return "Confirming your move…";
    if (game.turn !== state.side) return `Opponent’s turn · ${icon(game.turn)}`;
  }
  if (isComputerTurn()) return WORDS.thinking(icon(game.turn));
  const action = game.turn === "tiger" ? WORDS.moveTiger : game.goatsInHand > 0 ? WORDS.placeGoat : WORDS.moveGoat;
  return vs ? WORDS.yourTurn(icon(game.turn), action)
            : WORDS.turn2p(icon(game.turn), game.turn === "tiger" ? "Tigers" : "Goats", action);
}

// Put a data-result="win|lose|draw" label on an element (CSS colours it), or remove it.
function setResult(el, result) { if (result) el.dataset.result = result; else delete el.dataset.result; }

// ---- drawing: builds simple HTML elements; the CSS decides how they look ----
const place = p => `left:${(p % 5) * 25}%;top:${Math.floor(p / 5) * 25}%`;

const grid = $("grid");
const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const tokens = new Map();
const buttons = [];
let lines = "", effect = null, audio;
for (let p=0; p<25; p++) {
  for (const q of Rules.adj[p]) if (q>p)
    lines += `<line x1="${p%5*25}" y1="${Math.floor(p/5)*25}" x2="${q%5*25}" y2="${Math.floor(q/5)*25}"/>`;
}
grid.innerHTML = '<svg class="lines" aria-hidden="true" viewBox="0 0 100 100">'+lines+'</svg>';
for (let p=0; p<25; p++) {
  const el = document.createElement("button");
  el.type = "button"; el.dataset.p = p; el.style.cssText = place(p);
  grid.append(el); buttons.push(el);
}
function soundOn() { return $("sound").getAttribute("aria-pressed") === "true"; }
function setSound(value) {
  $("sound").textContent = value ? "Sound on" : "Sound off";
  $("sound").setAttribute("aria-pressed",String(value));
}
try { setSound(localStorage.getItem("sound")==="on"); } catch { setSound(false); }
document.addEventListener("click", () => {
  if (soundOn() && window.AudioContext) { audio ||= new AudioContext(); audio.resume(); }
});
$("sound").onclick = () => {
  setSound(!soundOn());
  try { localStorage.setItem("sound",soundOn()?"on":"off"); } catch {}
};
function tap(freq, delay=0) {
  if (!soundOn() || !audio) return;
  const tone = audio.createOscillator(), volume = audio.createGain(), t = audio.currentTime + delay;
  tone.type = "triangle"; tone.frequency.setValueAtTime(freq,t);
  tone.frequency.exponentialRampToValueAtTime(freq*.74,t+.1);
  volume.gain.setValueAtTime(.09,t); volume.gain.exponentialRampToValueAtTime(.0001,t+.14);
  tone.connect(volume).connect(audio.destination); tone.start(t); tone.stop(t+.15);
}
function clearEffect() {
  effect = null;
  grid.querySelectorAll(".dying,.fleck").forEach(el=>el.remove());
  for (const el of tokens.values()) el.getAnimations?.().forEach(a=>a.cancel());
}
function landed(run) {
  if (run !== effect || !run.done || run.played || (isOnline() && Multiplayer.state.preview)) return;
  run.played = true;
  tap(run.capture ? 200 : 405);
  if (game.winner) { tap(552,.14); tap(736,.26); }
  if (run.capture && !reduced()) {
    $("captured").closest(".stat").animate?.([{scale:1},{scale:1.09},{scale:1}],160);
    for (const [x,y] of [[-18,-12],[15,-16],[19,9],[-13,16]]) {
      const dot = document.createElement("i"); dot.className="fleck"; dot.style.cssText = place(run.to); grid.append(dot);
      const a = dot.animate?.([{opacity:1},{opacity:0,transform:`translate(${x}px,${y}px)`}],200);
      if (a) a.onfinish = () => dot.remove(); else dot.remove();
    }
  }
}
function patchBoard(anim) {
  const playable = canPlay(), signature = JSON.stringify([game.board, selected, game.lastMove, playable, focusPoint]);
  if (boardSignature === signature && !anim) return;
  boardSignature = signature;
  if (anim) {
    clearEffect();
    if (anim.from !== null && tokens.has(anim.from)) {
      const el = tokens.get(anim.from); tokens.delete(anim.from); tokens.set(anim.to,el);
    }
  }
  const moves = selected === null ? [] : Rules.movesFrom(game,selected);
  buttons.forEach((el,p) => {
    const move = moves.find(m=>m.to===p), kind = game.board[p];
    el.className = "point" + (move ? move.over === null ? " move" : " capture" : "") +
      (game.lastMove?.from === p ? " last-from" : "");
    el.tabIndex = p === focusPoint ? 0 : -1;
    el.setAttribute("aria-pressed",String(selected===p)); el.setAttribute("aria-disabled",String(!playable));
    el.setAttribute("aria-label",`Row ${Math.floor(p/5)+1}, column ${p%5+1}: ${kind||"empty"}${move ? move.over===null ? ", legal move" : ", capture available" : ""}`);
    let piece = tokens.get(p);
    if (piece && (!kind || !piece.classList.contains(kind))) {
      tokens.delete(p);
      if (anim?.over===p && !reduced()) {
        piece.className="piece goat dying"; piece.onanimationend=event=>event.currentTarget.remove();
      } else piece.remove();
      piece=null;
    }
    if (!kind) return;
    if (!piece) {
      piece = document.createElement("div"); piece.setAttribute("aria-hidden","true");
      grid.append(piece); tokens.set(p,piece);
    }
    piece.style.cssText=place(p);
    piece.className="piece "+kind+(selected===p?" selected":"")+(game.lastMove?.to===p?" last-destination":"");
  });
  if (!anim) return;
  const {from,to,over} = anim, piece=tokens.get(to), capture=over!==null;
  const run = effect = {capture,to,done:false,played:false};
  piece.classList.add(from===null ? "drop" : capture ? "hop" : "slide");
  const dx = (from%5-to%5)*20.5, dy = (Math.floor(from/5)-Math.floor(to/5))*20.5;
  const frames = from===null ? [{scale:1.12,opacity:0},{scale:.97,offset:.75},{scale:1,opacity:1}] :
    [{translate:`${dx}cqw ${dy}cqw`}, ...(capture ? [{translate:`${dx/2}cqw ${dy/2-3}cqw`,scale:1.1,offset:.5}] : []), {translate:"0 0",scale:1}];
  const animation = !reduced() && piece.animate?.(frames,{duration:from===null?165:capture?300:180,easing:capture?"ease-in-out":"cubic-bezier(.22,.75,.2,1)"});
  function complete() {
    run.done=true;
    if (run!==effect) return;
    landed(run);
    if (game.winner) updatePopup(resultForMe());
  }
  if (animation) animation.onfinish=complete; else complete();
}

function render() {
  const anim = animate; animate=null;
  patchBoard(anim);
  if (effect) landed(effect);

  // status line + turn banner colour
  const result = resultForMe();
  const text = statusText(result);
  if ($("status").textContent !== text) $("status").textContent = text;

  // side panel
  $("phaseLine").textContent = game.winner ? "Game over" : game.goatsInHand > 0 ? "Placement phase" : "Movement phase";
  if (game.winner) delete $("turn").dataset.side; else $("turn").dataset.side = game.turn;   // while playing: tinted by side
  setResult($("turn"), result);                                                              // at the end: green / red / blue
  document.querySelectorAll(".cpu-only").forEach(el => el.hidden = !vsComputer());   // hide computer options in 2-player mode
  $("inHand").textContent   = game.goatsInHand;
  $("onBoard").textContent  = game.board.filter(v => v === "goat").length;
  $("captured").textContent = game.captured;
  $("undo").disabled        = findUndoIndex() < 0;
  renderOnline();

  if (!game.winner || !effect || effect.done) updatePopup(result);
}

function updatePopup(result) {
  const wasOpen = $("overlay").style.display === "flex";
  const showPopup = game.winner && !popupClosed;
  $("overlay").style.display = showPopup ? "flex" : "none";
  setResult($("popup"), showPopup ? result : null);
  if (showPopup) {
    $("overTitle").textContent = result === "draw" ? "Draw" : vsComputer() || isOnline() ? statusText(result) : WORDS.win(game.winner);
    $("overMsg").textContent = game.winner === "Draw" ? WORDS.over.draw
      : game.winner === "Goats" ? WORDS.over.trapped
      : game.captured >= Rules.config.capturesToWin ? WORDS.over.captured : WORDS.over.stuck;
    if (game.resultReason === "resignation") $("overMsg").textContent = Multiplayer.state.side==="spectator" ?
      (game.winner==="Tigers" ? "Goats resigned." : "Tigers resigned.") : result === "win" ? "Your opponent resigned." : "You resigned.";
    if (game.resultReason === "disconnect") $("overMsg").textContent = "The reconnect window ended.";
    if (game.resultReason === "timeout") $("overMsg").textContent = "Time expired.";
    if (game.resultReason === "abandoned") $("overMsg").textContent = "Both players disconnected.";
    if (!wasOpen) { returnFocus = document.activeElement; $("overClose").focus(); }
  } else if (wasOpen) {
    if (returnFocus?.isConnected) returnFocus.focus();
    else $("grid").querySelector(`[data-p="${focusPoint}"]`)?.focus();
  }
}

function canPlay() {
  if (!game || game.winner || isComputerTurn()) return false;
  if (!isOnline()) return true;
  const state = Multiplayer.state;
  return state.connected && !state.busy && !state.pending && state.room?.status === "active" && state.side === game.turn;
}

function canRematch() {
  const state = Multiplayer.state;
  return !state.room?.clock && state.connected && !state.busy && !state.pending && state.room?.status === "finished"
    && state.room.players.every(p => p.connected && !p.left) && !state.room.rematchVotes.includes(state.playerId);
}

function renderOnline() {
  const online = isOnline(), state = Multiplayer.state, room = state.room;
  document.body.classList.toggle("lobby",online && !room);
  for(const link of document.querySelectorAll(".dashLink")){
    const keepGame=online&&room&&["active","waiting","paused"].includes(room.status);
    link.target=keepGame?"_blank":"_self";
    link.rel="noopener";
    link.title=keepGame?"Open dashboard in a new tab and keep the game connected":"Player dashboard";
  }
  $("onlinePanel").hidden = !online;
  $("undo").hidden = online;
  $("new").hidden = online && !room;
  $("new").textContent = online ? "Request rematch" : "New game";
  $("new").disabled = online && !canRematch();
  $("overNew").textContent = online ? "Request rematch" : "New game";
  $("overNew").hidden = false;
  $("overNew").disabled = online && !canRematch();
  $("mode").disabled = online && (state.busy || state.pending);
  if (!online) return;
  $("connectionStatus").textContent = state.connected ? state.busy ? roomOperationText() : "Connected" : state.available ? "Connecting to server…" : "Online play unavailable";
  $("connectionStatus").dataset.connected = String(state.connected);
  $("retryConnection").hidden = state.connected && !state.error;
  $("retryConnection").disabled = state.busy || state.pending;
  $("roomLobby").hidden = !!room; $("roomDetails").hidden = !room;
  $("createRoom").disabled = $("joinRoom").disabled = !state.connected || state.busy || state.pending;
  $("networkError").textContent = state.error; $("networkError").hidden = !state.error;
  if (!room) return;
  $("copyInvite").hidden = false;
  const copyLabel = room.clock ? "Copy spectator link" : "Copy invite link";
  $("copyInvite").dataset.label = copyLabel;
  $("resign").hidden = state.side==="spectator";
  $("new").hidden = $("overNew").hidden = !!room.clock;
  $("activeRoomCode").textContent = room.code;
  $("playerList").textContent = room.players.map(p => `${p.id === state.playerId ? "You" : p.name} · ${p.side === "goat" ? "Goats" : "Tigers"} · ${p.left ? "Left" : p.connected ? "Connected" : "Disconnected"}`).join("\n");
  const voted = room.rematchVotes.includes(state.playerId);
  $("roomHelp").textContent = room.status === "waiting" ? "Share the invite link with your friend."
    : room.status === "paused" ? "Your seat is reserved while reconnecting. Play resumes when both players return."
    : room.status === "finished" ? voted ? "Rematch requested. Waiting for your opponent." : room.players.some(p => p.left) ? "Your opponent left. Leave this room to create another." : "Both players can request a rematch to play again and swap sides."
    : "You control your assigned side. Leaving or switching modes resigns this match.";
  if (room.clock) $("roomHelp").textContent = state.side==="spectator" ? "Watching a public match" :
    room.status==="finished" ? "Game saved to your history." : "Ranked - Your clock keeps running if you disconnect.";
  $("resign").disabled = !state.connected || state.busy || state.pending || !["active", "paused"].includes(room.status);
  $("leaveRoom").disabled = !state.connected || state.busy || state.pending;
  const url = new URL(window.location.href); url.search = ""; url.searchParams.set(room.clock?"watch":"room", room.code); url.hash = "";
  if ($("inviteLink").value !== url.href) {
    $("copyInvite").textContent = copyLabel; $("inviteFallback").hidden = true;
    $("inviteLink").value = url.href;
  }
}

Multiplayer.subscribe(state => {
  if (!isOnline()) return;
  if (state.room) {
    const displayedGame = state.preview?.game || state.room.game;
    const moveNumber = state.preview?.moveNumber ?? state.room.moveNumber;
    if (moveNumber < seenMoveNumber || seenGameId !== state.room.gameId) clearEffect();
    if (seenGameId !== state.room.gameId) { popupClosed = false; selected = null; animate = null; }
    else if (moveNumber > seenMoveNumber) { animate = displayedGame.lastMove; selected = null; }
    seenGameId = state.room.gameId; seenMoveNumber = moveNumber;
    game = { ...displayedGame, positionCounts: {} };
  } else if (seenGameId) {
    clearEffect(); game = Rules.newGame(); seenGameId = null; seenMoveNumber = 0; popupClosed = false; selected = null;
  }
  render();
});

// ---- start-up ----

document.querySelectorAll("[data-rule]").forEach(el => el.textContent = Rules.config[el.dataset.rule]);

$("grid").addEventListener("click", e => { const pt = e.target.closest(".point"); if (pt) onPointClick(Number(pt.dataset.p)); });
$("grid").addEventListener("keydown", e => {
  const point = e.target.closest(".point"); if (!point) return;
  const p = Number(point.dataset.p), row = Math.floor(p / 5), col = p % 5;
  const next = e.key === "ArrowLeft" && col > 0 ? p - 1 : e.key === "ArrowRight" && col < 4 ? p + 1
    : e.key === "ArrowUp" && row > 0 ? p - 5 : e.key === "ArrowDown" && row < 4 ? p + 5 : null;
  if (!e.key.startsWith("Arrow")) return;
  e.preventDefault();
  if (next !== null) {
    focusPoint = next; $("grid").querySelectorAll(".point").forEach(el => el.tabIndex = Number(el.dataset.p) === next ? 0 : -1);
    $("grid").querySelector(`[data-p="${next}"]`).focus();
  }
});
$("new").onclick = newGame;
$("undo").onclick = undo;
$("overNew").onclick = newGame;
$("overClose").onclick = () => { popupClosed = true; render(); };
$("mode").onchange = async () => {
  const mode = $("mode").value;
  if (previousMode === "online") {
    const state = Multiplayer.state;
    if (!state.connected) Multiplayer.suspend();
    else {
      $("mode").value = "online";
      if (["active","paused"].includes(state.room?.status) && state.side !== "spectator" &&
          !confirm("Switching modes will resign this game. Continue?")) return;
      if (!await Multiplayer.leave()) { render(); return; }
      $("mode").value = mode;
    }
  }
  previousMode = mode; resetLocal();
  if (mode === "online") Multiplayer.start();
};
$("mySide").onchange = newGame;
if (window.innerWidth >= 1296) $("about").open = true;   // show the rules on wide screens

$("createRoom").onclick = () => Multiplayer.create($("roomSide").value, $("playerName").value);
$("retryConnection").onclick = () => Multiplayer.retry();
$("joinForm").onsubmit = e => { e.preventDefault(); Multiplayer.join($("roomCode").value, $("playerName").value); };
$("resign").onclick = () => Multiplayer.resign();
for (const link of document.querySelectorAll(".dashLink")) {
  link.addEventListener("click", async event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
        !isOnline() || Multiplayer.state.room?.status !== "finished") return;
    event.preventDefault();
    if (await Multiplayer.leave()) location.assign(link.href);
  });
}
$("leaveRoom").onclick = async () => {
  if (["active","paused"].includes(Multiplayer.state.room?.status) && Multiplayer.state.side !== "spectator" &&
      !confirm("Leave and resign this game?")) return;
  if (await Multiplayer.leave()) { history.replaceState(null,"",location.pathname); inviteMode(false); resetLocal(); Multiplayer.start(); } };
let copyTimer;
$("copyInvite").onclick = async () => {
  try { await navigator.clipboard.writeText($("inviteLink").value); $("copyInvite").textContent = "Invite copied";
    clearTimeout(copyTimer); copyTimer = setTimeout(() => $("copyInvite").textContent = $("copyInvite").dataset.label, 2000); }
  catch { $("inviteFallback").hidden = false; $("inviteLink").focus(); $("inviteLink").select(); }
};
$("popup").addEventListener("keydown", e => {
  if (e.key === "Escape") { e.preventDefault(); popupClosed = true; render(); }
  if (e.key === "Tab") {
    const buttons = [...$("popup").querySelectorAll("button:not(:disabled):not([hidden])")];
    const first = buttons[0], last = buttons[buttons.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});
const watchCode = new URLSearchParams(location.search).get("watch");
const invitedRoom = new URLSearchParams(window.location.search).get("room");
const params=new URLSearchParams(location.search);
const rankedCode=params.get('seat');
if(params.has('rules')) { $('about').open=true; $('about').scrollIntoView?.(); }
if (!Multiplayer.state.available) {
  $("mode").querySelector('[value="online"]').remove();
  $("clubOpen").hidden = true;
  for (const link of document.querySelectorAll(".dashLink")) link.hidden = true;
  $("localMode").hidden = false;
  $("onlineGuide").textContent = "Local play";
  $("onlineGuide").nextElementSibling.textContent =
    "Play against the computer or take turns on this device. Accounts and online matches require the Baagh-Chaal server.";
} else if (rankedCode || params.get('mode')==='online' || watchCode || invitedRoom || Multiplayer.hasSavedSeat()) {
  $("mode").value = "online"; previousMode = "online"; if (invitedRoom) $("roomCode").value = invitedRoom.toUpperCase();
}
resetLocal();
if (isOnline()) Multiplayer.start().then(()=>{
  if((watchCode||rankedCode) && !Multiplayer.hasSavedSeat()) Multiplayer.openMatch(watchCode||rankedCode,!!watchCode);
});

function inviteMode(on) {
  $("inviteHeading").hidden = $("otherRoom").hidden = !on;
  document.querySelectorAll(".createOnly").forEach(el => el.hidden = on);
}
if (invitedRoom) inviteMode(true);
$("otherRoom").onclick = () => inviteMode(false);
