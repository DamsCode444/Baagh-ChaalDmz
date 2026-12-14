(() => {
  if (!Multiplayer.state.available) return;
  const club = $("club"),
    auth = $("auth"),
    message = $("clubMessage");
  const intentFromDashboard=new URLSearchParams(location.search).get("hub");
  let user,
    action = "login",
    waiting = false,
    timer,
    offset = 0,
    refreshing = false;
  const link = new URLSearchParams(location.hash.slice(1));
  async function api(path, data) {
    const response = await fetch((window.GAME_ORIGIN || "") + "/api/" + path, {
      credentials: "include",
      ...(data
        ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }
        : {}),
    });
    const value = await response.json();
    if (!response.ok) throw Error(value.error);
    if (value.message) message.textContent = value.message;
    return value;
  }
  function run(work) {
    return async (event) => {
      event?.preventDefault();
      try {
        await work();
      } catch (error) {
        message.textContent = error.message;
      }
    };
  }
  function mode(value) {
    action = value;
    $("signupName").hidden = value !== "register";
    auth.elements.name.required = value === "register";
    auth.elements.name.disabled = value !== "register";
    $("authPassword").hidden = value === "recover";
    $("authEmail").hidden = value === "reset";
    auth.elements.password.disabled = $("authPassword").hidden;
    auth.elements.password.autocomplete = value === "login" ? "current-password" : "new-password";
    auth.elements.email.disabled = $("authEmail").hidden;
    $("authSubmit").textContent = {
      login: "Sign in",
      register: "Create account",
      recover: "Send recovery link",
      reset: "Change password",
    }[value];
    $("register").textContent = value === "login" ? "Register" : "Back to sign in";
  }
  function row(parent, text) {
    const line = document.createElement("div");
    line.className = "hubRow";
    const label = document.createElement("span");
    label.textContent = text;
    line.append(label);
    $(parent).append(line);
    return line;
  }
  function button(line, label, fn) {
    const b = document.createElement("button");
    b.textContent = label;
    b.onclick = run(fn);
    line.append(b);
  }
  function review(data) {
    let i = 0;
    function draw() {
      const state = Rules.newGame();
      for (const move of data.actions.slice(0, i)) Rules.play(state, move);
      $("replayBoard").innerHTML = grid.querySelector("svg").outerHTML;
      state.board.forEach((piece, p) => {
        const el = document.createElement("span");
        el.className = piece ? "piece " + piece : "replayDot";
        el.style.cssText = place(p);
        $("replayBoard").append(el);
      });
      $("ply").textContent =
        "Move " +
        i +
        " / " +
        data.actions.length +
        (i === data.actions.length ? " · " + data.winner + " · " + data.reason : "");
      $("back").disabled = !i;
      $("forward").disabled = i === data.actions.length;
    }
    $("back").onclick = () => {
      i--;
      draw();
    };
    $("forward").onclick = () => {
      i++;
      draw();
    };
    $("endReview").onclick = () => $("review").close();
    draw();
    $("review").showModal();
  }
  async function enter(code, watch = false) {
    if (Multiplayer.state.room || Multiplayer.hasSavedSeat()) throw Error("Leave your current room first.");
    if (!isOnline()) {
      $("mode").value = "online";
      await $("mode").onchange();
    }
    await Multiplayer.start();
    if (await Multiplayer.openMatch(code, watch)) {
      waiting = false;
      club.close();
    } else throw Error(Multiplayer.state.error || "Try opening the match again.");
  }
  let lastLive, lastCups;
  async function refresh(liveOnly = false) {
    if (!user || refreshing) return;
    refreshing = true;
    try {
      const data = await api(liveOnly ? "hub?live=1" : "hub");
      if (lastLive !== JSON.stringify(data.live)) {
        lastLive = JSON.stringify(data.live);
        $("matches").replaceChildren();
        for (const match of data.live)
          button(row("matches", match.players.join(" vs ")), match.mine ? "Play" : "Watch", () =>
            enter(match.code, !match.mine),
          );
      }
      if (data.history) {
        $("history").replaceChildren();
        for (const { data: game } of data.history)
          button(row("history", game.goat + " vs " + game.tiger + " \u00b7 " + game.winner), "Replay", () =>
            review(game),
          );
        if (!data.history.length) row("history", "Your finished games will appear here.");
      }
      if (lastCups !== JSON.stringify(data.cups)) {
        lastCups = JSON.stringify(data.cups);
        $("cups").replaceChildren();
        for (const cup of data.cups) {
          const name = (id) => cup.players.find((p) => p.id === id)?.name;
          const line = row(
            "cups",
            cup.title + " · " + (cup.winner ? "Winner " + name(cup.winner) : cup.players.length + " players"),
          );
          const act = (action) => async () => {
            await api("cup", { action, id: cup.id });
            await refresh();
          };
          if (!cup.rounds.length) {
            if (!cup.players.some((p) => p.id === user.id)) button(line, "Join", act("join"));
            else button(line, "Withdraw", act("withdraw"));
            if (user.admin) button(line, "Start", act("start"));
          }
          cup.rounds.forEach((round, i) =>
            round.forEach((match) =>
              row(
                "cups",
                "R" +
                  (i + 1) +
                  " · " +
                  match.ids.map(name).join(" vs ") +
                  (match.winner ? " → " + name(match.winner) : ""),
              ),
            ),
          );
        }
        if (!data.cups.length) row("cups", "No tournaments yet.");
      }
      if (data.active && waiting) {
        waiting = false;
        await enter(data.active);
      }
      $("queue").disabled = !!data.active;
      $("queue").textContent = waiting
        ? "Cancel search"
        : data.active
          ? "Match in progress"
          : "Find ranked game";
    } finally {
      refreshing = false;
    }
  }
  async function load() {
    const me = await api("me");
    user = me.user;
    $("recover").hidden = !me.mail;
    $("mailNotice").hidden = me.mail || !!user;
    $("guest").hidden = !!user;
    $("member").hidden = !user;
    $("leaders").replaceChildren();
    for (const p of await api("leaders"))
      row("leaders", p.name + " · " + p.rating + " · " + p.games + " games " + p.bio);
    if (!user || (link.has("reset") && action === "reset")) {
      $("guest").hidden = false;
      $("member").hidden = true;
      return;
    }
    $("profile").textContent = user.name + " · " + user.rating + " Elo";
    $("bio").elements.bio.value = user.bio;
    $("cupForm").hidden = !user.admin;
    $("reports").replaceChildren();
    if (user.admin)
      for (const report of await api("reports")) {
        const line = row("reports", report.name + " · " + report.reason);
        for (const status of ["dismissed", "resolved", "suspended"])
          button(line, status === "suspended" ? "Suspend 24h" : status, async () => {
            await api("review", { id: report.id, status });
            await load();
          });
      }
    await refresh();
  }
  mode("login");
  $("register").onclick = () => mode(action === "login" ? "register" : "login");
  $("recover").onclick = () => mode("recover");
  auth.onsubmit = run(async () => {
    const response = await api("auth/" + action, {
      ...Object.fromEntries(new FormData(auth)),
      key: link.get("reset"),
    });
    link.delete("reset");
    auth.reset();
    mode("login");
    if (!response.message) message.textContent = "";
    await load();
    if(user && !Multiplayer.state.room) {
      if(intentFromDashboard)location.assign('/dashboard');
      else if(isOnline()) location.reload();
    }
  });
  $("logout").onclick = run(async () => {
    if (Multiplayer.state.room) throw Error("Leave the current match before signing out.");
    if (waiting) await search(false);
    await api("auth/logout", {});
    location.reload();
  });
  for (const [form, path] of [
    ["cupForm", "cup"],
    ["bio", "profile"],
    ["report", "report"],
  ])
    $(form).onsubmit = run(async () => {
      await api(path, { ...Object.fromEntries(new FormData($(form))), action: "create" });
      $(form).reset();
      await load();
    });
  async function search(join) {
    if (join && (Multiplayer.state.room || Multiplayer.hasSavedSeat()))
      throw Error("Leave your current room first.");
    const result = await api("queue", { join });
    waiting = !!result.waiting;
    $("queue").textContent = waiting ? "Cancel search" : "Find ranked game";
    if (result.code) await enter(result.code);
  }
  $("queue").onclick = run(() => search(!waiting));
  let autoRank=false;
  $("clubOpen").onclick = run(async () => {
    message.textContent = "";
    club.showModal();
    timer = setInterval(
      run(async () => {
        if (waiting) await search(true);
        if (user && club.open) await refresh(true);
      }),
      5000,
    );
    await load();
    if(autoRank && user && club.open){
      autoRank=false;
      await search(true);
    }
  });
  $("clubClose").onclick = () => club.close();
  club.onclose = () => {
    clearInterval(timer);
    if (waiting) run(() => search(false))();
  };
  if (link.has("verify") || link.has("reset")) {
    history.replaceState(null, "", location.pathname + location.search);
    $("clubOpen").click();
    if (link.has("verify")) run(() => api("auth/verify", { key: link.get("verify") }))();
    else mode("reset");
  }
  // Dashboard actions enter the same room and matchmaking flows as the hub.
  if (window.fetch) {
    const query=new URLSearchParams(location.search);
    const intent=query.get('hub');
    const target=sessionStorage.getItem('challenge');
    sessionStorage.removeItem('challenge');
    if(intent||query.has('mode')||query.has('seat')||query.has('rules')) history.replaceState(null,'',location.pathname);
    if(intent){
      autoRank=intent==='ranked'&&sessionStorage.getItem('find-ranked')==='1';
      sessionStorage.removeItem('find-ranked');
      $('clubOpen').click();
    }
    if(target&&query.get('mode')==='online'){
      run(async()=>{
        await Multiplayer.start();
        if(Multiplayer.hasSavedSeat())throw Error("Leave your current game before inviting friends.");
        const reply=await Multiplayer.create('goat','');
        if(!reply)return;
        try{
          await api('friend',{name:target,action:'invite',room:reply.room.code});
          $('roomHelp').textContent='Invitation sent to '+target+'. Valid for five minutes.';
        }catch{$('roomHelp').textContent='Invitation failed. Share the private link instead.'}
      })().then(()=>{if(message.textContent)alert(message.textContent)});
    }
    api('me').then(async me=>{
      if(!me.user)return;
      const ping=()=>api('presence',{}).catch(()=>{});
      ping();setInterval(ping,20000);
      const gear=await api('gear');
      for(const key of ['tiger','goat','board','effect'])if(gear[key])document.body.dataset[key]=gear[key];
    }).catch(()=>{});
  }
  function showTime() {
    const room = Multiplayer.state.room,
      c = room?.clock;
    $("clocks").hidden = !isOnline() || (!c && room?.status !== "paused");
    if ($("clocks").hidden) return;
    const now = Date.now() + offset;
    if (!c) {
      const deadline = Math.min(
        ...room.players.filter((p) => p.disconnectDeadline).map((p) => p.disconnectDeadline),
      );
      $("clocks").textContent = "Reconnect · " + Math.max(0, Math.ceil((deadline - now) / 1000)) + "s";
      return;
    }
    $("clocks").textContent = ["goat", "tiger"]
      .map((side) => {
        const left = Math.max(
          0,
          Math.ceil(
            (c[side] -
              (room.status === "active" && room.game.turn === side ? Math.max(0, now - c.since) : 0)) /
              1000,
          ),
        );
        return (
          (side === "goat" ? "Goats " : "Tigers ") +
          Math.floor(left / 60) +
          ":" +
          String(left % 60).padStart(2, "0")
        );
      })
      .join("     ");
  }
  Multiplayer.subscribe(showTime);
  let clockTimer;
  Multiplayer.subscribe(() => {
    clearInterval(clockTimer);
    if (!$("clocks").hidden) clockTimer = setInterval(showTime, 500);
  });
  if (window.fetch && !window.GAME_ORIGIN)
    fetch("/health")
      .then((r) => r.json())
      .then((r) => {
        if (r.now) offset = r.now - Date.now();
      })
      .catch(() => {});
})();
