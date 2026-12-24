/* ================================================================
   Multiplayer rooms (peer-to-peer WebRTC via PeerJS)  [FILE: assets/js/07-multiplayer.js]
   - Host creates a room: peer id "normandy-tank-<CODE>" on the
     public PeerJS broker (signaling only). Guests connect by code.
   - Host-authoritative: host simulates every tank (humans + AI),
     guests send inputs ~20Hz, host broadcasts snapshots ~18Hz
     plus events (hit/knockout/kill feed) so vibration and XP
     fire on each player's own device.
   - Teams (Red vs Blue, friendly fire off) or Free-for-all.
   - Solo modes never touch this; they work fully offline.
   ================================================================ */
const MP_VERSION = 2; /* v2: crater/smoke-grenade/AP-X/track protocol */
const MP_MAX_HUMANS = 8;
const MP_MAX_TANKS = 12; // humans + AI cap; AI fill yields as humans join
const MP_FFA_COLORS = ["#2e86c1","#c0392b","#27ae60","#e67e22","#8e44ad","#16a085","#d4ac0d","#d6336c","#5d8a2e","#7d6608","#1a5276","#922b21"];
const MP_DIFFS = { easy:{dmg:0.68,hp:0.85,err:1.55}, normal:{dmg:1,hp:1,err:1}, hard:{dmg:1.3,hp:1.22,err:0.62} };
const MP = {
  active: false, role: null, peer: null, code: "", phase: "idle", // idle|lobby|match|ended
  settings: { teams: true, autoBalance: true, aiFill: true, aiCount: 4, aiDiff: "normal", killTarget: 30, mapId: "normandy" },
  players: [], conns: new Map(), myId: null, hostConn: null,
  pingMs: null, lastPingAt: 0, status: "", statusKind: "",
  entities: [], viewEntities: [], viewMap: new Map(),
  snapPrev: null, snapCurr: null, snapPrevAt: 0, snapCurrAt: 0,
  inputSeq: 0, lastInputSent: 0, lastSnapSent: 0, mineSeq: 0, smokeSeq: 0,
  evSeq: 0, seenEv: new Set(), localCd: null, repairPulseUntil: 0,
  localInput: null, localTurret: 0, pred: null, prevFire: false,
  joining: false, creating: false, joinTimer: 0, createAttempts: 0,
  guestSeq: 0, tick: 0, weatherUntil: 0, eventAt: 0, endInfo: null,
  view: "choice", lastAction: null, lastCode: "",
  endAwarded: false, rematchReqs: new Set(), leaving: false,
  lastLobbyBroadcast: 0, syncTimer: 0,
  clientId: "c" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36),
  joinAttempt: 0, joinCode: "", helloTimer: 0, brokerTimer: 0, brokerTries: 0,
};
function mpAllyView(b) {
  if (MP.active) return MP.settings.teams && b.team === G.team;
  return b.team === G.team && G.mode !== "lts";
}
function mpLocalPlayer() { return MP.players.find((pl) => pl.id === MP.myId) || null; }
function mpLocalColor() {
  const e = MP.viewEntities.find((x) => x.id === MP.myId);
  if (e && e.color) return e.color;
  return MP.settings.teams ? TEAM_COLORS[G.team] : MP_FFA_COLORS[0];
}
function mpSetStatus(text, kind) {
  MP.status = text || ""; MP.statusKind = kind || "";
  const el = $("mpStatus");
  if (el) { el.textContent = MP.status; el.className = "mp-status" + (kind ? " " + kind : ""); }
  const retry = $("mpRetry");
  if (retry) retry.classList.toggle("on", kind === "bad" && !!MP.lastAction && !MP.active && !MP.creating && !MP.joining);
}
function mpInviteText(code) {
  // Invite by room code, not by page URL: the code works wherever the
  // game is opened (downloaded file, live link, or inside an app).
  return "Join my Normandy Tank Battle room: " + (code || MP.code) +
    " — open the game, tap Multiplayer → Join room, and enter the code. Up to " +
    MP_MAX_HUMANS + " players!";
}
async function mpCopyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    mpSetStatus(okMsg, "good");
    return true;
  } catch (e) {
    mpSetStatus("Copy was blocked here — share this instead: " + text, "bad");
    return false;
  }
}
function mpRememberCode(code) {
  if (!code) return;
  MP.lastCode = code;
  store.set("tank-last-room", code);
  const hint = $("mpLastRoom");
  if (hint) hint.textContent = "Last room: " + code;
}
function mpMyName() {
  const n = ($("callsign").value || settings.callsign || "").trim().slice(0, 18);
  return n || "Commander";
}
function mpGenCode() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}
function mpPeerOptions(relayOnly) {
  // NOTE: passing config.iceServers REPLACES PeerJS's defaults, so the
  // TURN relay servers PeerJS ships with must be listed explicitly.
  // STUN-only meant players behind symmetric NAT / mobile CGNAT could
  // never connect at all, however many slots the room had free.
  const config = { iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
    { urls: ["turn:eu-0.turn.peerjs.com:3478", "turn:us-0.turn.peerjs.com:3478",
             "turn:eu-0.turn.peerjs.com:3478?transport=tcp",
             "turn:us-0.turn.peerjs.com:3478?transport=tcp"],
      username: "peerjs", credential: "peerjsp" },
  ] };
  if (relayOnly) config.iceTransportPolicy = "relay";
  return { debug: 0, config };
}
function mpEffectiveAiCount() {
  if (!MP.settings.aiFill) return 0;
  return Math.max(0, Math.min(MP.settings.aiCount || 0, MP_MAX_TANKS - MP.players.length));
}
function mpPeerAvailable() {
  return typeof window.Peer === "function" && typeof RTCPeerConnection === "function";
}

/* ---------- room UI ---------- */
function mpRenderRoom() {
  const panel = $("mpRoomPanel");
  if (!panel) return;
  panel.classList.toggle("hidden", !MP.active);
  $("mpChoice").classList.toggle("hidden", MP.active || MP.view === "join");
  $("mpJoinPanel").classList.toggle("hidden", MP.active || MP.view !== "join");
  $("mpCreate").disabled = MP.active || MP.creating || MP.joining;
  $("mpShowJoin").disabled = MP.active || MP.creating || MP.joining;
  $("mpJoin").disabled = MP.active || MP.creating || MP.joining;
  $("mpJoinCode").disabled = MP.active || MP.creating || MP.joining;
  $("mpCreate").firstChild.textContent = MP.creating ? "Creating room… " : "＋ Create room";
  $("mpJoin").textContent = MP.joining ? "Joining…" : "Join room ▶";
  const shareBtn = $("mpShare");
  if (shareBtn) shareBtn.classList.toggle("hidden", !(MP.active && typeof navigator !== "undefined" && navigator.share));
  const retry = $("mpRetry");
  if (retry) retry.classList.toggle("on",
    MP.statusKind === "bad" && !!MP.lastAction && !MP.active && !MP.creating && !MP.joining);
  if (!MP.active) return;
  $("mpRoomCode").textContent = MP.code || "·····";
  const guestCount = MP.players.filter((pl) => !pl.host).length;
  const countLabel = MP.players.length + "/" + MP_MAX_HUMANS;
  const pc = $("mpPlayerCount");
  if (pc) pc.textContent = countLabel + (MP.players.length >= MP_MAX_HUMANS ? " — room full" : "");
  $("mpRoomPhase").textContent = MP.role === "host"
    ? (guestCount === 0
      ? "Waiting for friends — share the code or invite (up to " + MP_MAX_HUMANS + " players). You can also start now vs AI."
      : "Connected ✓ — Players " + countLabel + ". " +
        (MP.players.length >= MP_MAX_HUMANS ? "Room full. " : "Share the code to invite more. ") +
        "Press START BATTLE when ready.")
    : "Connected ✓ — Players " + countLabel + " · the host starts the match.";
  const me = mpLocalPlayer();
  $("mpPlayers").innerHTML = MP.players.map((pl, i) => {
    const color = MP.settings.teams ? TEAM_COLORS[pl.team] : MP_FFA_COLORS[i % MP_FFA_COLORS.length];
    return '<div class="playerrow"><span class="dot" style="background:' + color + '"></span>' +
      '<span class="pname">' + escapeHtml(pl.name) + (pl.id === MP.myId ? " (you)" : "") + "</span>" +
      (pl.host ? '<span class="badge host">HOST</span>' : "") +
      (MP.settings.teams
        ? '<span class="badge ' + pl.team + '">' + pl.team.toUpperCase() + "</span>"
        : '<span class="badge">FREE-FOR-ALL</span>') +
      "<span>" + escapeHtml(tankById(pl.tankId).name) + "</span>" +
      (pl.ready || pl.host ? '<span class="badge ready">READY</span>' : '<span class="badge">not ready</span>') +
      (pl.ping != null ? '<span class="badge">' + Math.round(pl.ping) + " ms</span>" : "") +
      "</div>";
  }).join("") || '<p class="hint">No players yet.</p>';
  const isHost = MP.role === "host";
  $("mpSettingsWho").textContent = isHost ? "(you control these)" : "(set by the host)";
  $("mpMapGrid").innerHTML = mapCardsHtml(MP.settings.mapId || "normandy", "data-mpmap", !isHost);
  paintMapPreviews($("mpMapGrid"));
  document.querySelectorAll("#mpTeamsSeg button").forEach((b) => {
    b.setAttribute("aria-pressed", String((b.dataset.mpteams === "teams") === MP.settings.teams));
    b.disabled = !isHost;
  });
  document.querySelectorAll("#mpTeamSeg button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.mpteam === settings.team));
    b.disabled = !MP.settings.teams;
  });
  document.querySelectorAll("#mpAiDiffSeg button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.mpdiff === MP.settings.aiDiff));
    b.disabled = !isHost;
  });
  $("mpKillTarget").value = MP.settings.killTarget;
  $("mpKillTarget").disabled = !isHost;
  $("mpAiCount").value = String(MP.settings.aiCount);
  $("mpAiCount").disabled = !isHost || !MP.settings.aiFill;
  $("mpAiFill").setAttribute("aria-pressed", String(MP.settings.aiFill));
  $("mpAiFill").disabled = !isHost;
  $("mpAutoBalance").setAttribute("aria-pressed", String(MP.settings.autoBalance));
  $("mpAutoBalance").disabled = !isHost || !MP.settings.teams;
  $("mpReady").setAttribute("aria-pressed", String(!!(me && me.ready)));
  $("mpReady").textContent = me && me.ready ? "✓ Ready — tap to unready" : "✓ Ready";
  $("mpReady").classList.toggle("hidden", isHost);
  const guests = MP.players.filter((pl) => !pl.host).length;
  const notReady = MP.players.filter((pl) => !pl.host && !pl.ready).length;
  const canStart = isHost && MP.phase === "lobby" &&
    (guests >= 1 || mpEffectiveAiCount() > 0);
  $("mpStart").classList.toggle("hidden", !isHost);
  $("mpStart").disabled = !canStart;
  $("mpSettingsNote").textContent =
    mapById(MP.settings.mapId).icon + " " + mapById(MP.settings.mapId).name + " · " +
    (MP.settings.teams ? "Teams · first team to " : "Free-for-all · first player to ") +
    MP.settings.killTarget + " kills" +
    (MP.settings.aiFill
      ? " · " + mpEffectiveAiCount() + " AI (" + MP.settings.aiDiff + ")" +
        (mpEffectiveAiCount() < MP.settings.aiCount ? " — AI fill yields to humans" : "")
      : " · humans only") +
    (!isHost ? " · tap Ready and wait for the host"
      : guests === 0 ? " · waiting for friends"
      : notReady ? " · " + notReady + " not ready yet (you can still start)"
      : " · everyone ready!");
}

/* ---------- lobby state sync ---------- */
function mpLobbyState() {
  return {
    code: MP.code, phase: MP.phase,
    settings: Object.assign({}, MP.settings),
    players: MP.players.map((pl) => ({
      id: pl.id, name: pl.name, tankId: pl.tankId, team: pl.team,
      ready: !!pl.ready, host: !!pl.host, ping: pl.ping != null ? Math.round(pl.ping) : null,
    })),
  };
}
function mpBroadcastLobby() {
  if (MP.role !== "host") return;
  MP.lastLobbyBroadcast = performance.now();
  const msg = { t: "lobby", lobby: mpLobbyState() };
  for (const conn of MP.conns.values()) mpSend(conn, msg);
  mpRenderRoom();
}
function mpApplyLobby(lobby) {
  if (!lobby) return;
  MP.code = lobby.code || MP.code;
  MP.settings = Object.assign({}, MP.settings, lobby.settings || {});
  if (MP.settings.mapId && MAPS[MP.settings.mapId]) {
    settings.mapId = MP.settings.mapId;
    setMap(settings.mapId);
  }
  MP.players = Array.isArray(lobby.players) ? lobby.players : MP.players;
  if (MP.phase !== "match" && MP.phase !== "ended") MP.phase = "lobby";
  const me = mpLocalPlayer();
  if (me && MP.phase === "lobby") {
    // keep local pickers in step with the authoritative entry
    if (me.team) settings.team = me.team;
  }
  mpRenderRoom();
}
function mpSyncLocalProfile() {
  if (!MP.active) return;
  settings.callsign = $("callsign").value.trim();
  const me = mpLocalPlayer();
  if (me) { me.name = mpMyName(); me.tankId = settings.tankId; me.team = settings.team; }
  if (MP.role === "host") mpBroadcastLobby();
  else if (MP.hostConn) {
    clearTimeout(MP.syncTimer);
    MP.syncTimer = setTimeout(() => mpSend(MP.hostConn, {
      t: "update", name: mpMyName(), tankId: settings.tankId, team: settings.team,
      ready: !!(me && me.ready),
    }), 180);
    mpRenderRoom();
  }
}
function mpSend(conn, msg) {
  try { if (conn && conn.open) conn.send(msg); } catch (e) { /* peer gone */ }
}
function mpBroadcast(msg) {
  if (MP.role !== "host") return;
  for (const conn of MP.conns.values()) mpSend(conn, msg);
}
function mpSendToPlayer(playerId, msg) {
  const conn = MP.conns.get(playerId);
  if (conn) mpSend(conn, msg);
}
function mpFeed(text) {
  say(text);
  mpBroadcast({ t: "ev", kind: "feed", text });
}
function mpBanner(text) {
  showBanner(text);
  mpBroadcast({ t: "ev", kind: "banner", text });
}

/* ---------- create / join / leave ---------- */
function mpResetNetState() {
  MP.active = false; MP.role = null; MP.code = ""; MP.phase = "idle";
  MP.players = []; MP.conns = new Map(); MP.myId = null; MP.hostConn = null;
  MP.pingMs = null; MP.entities = []; MP.viewEntities = []; MP.viewMap = new Map();
  MP.snapPrev = null; MP.snapCurr = null; MP.pred = null; MP.endInfo = null;
  MP.joining = false; MP.creating = false; MP.leaving = false;
  MP.joinAttempt = 0; MP.brokerTries = 0;
  clearTimeout(MP.joinTimer); clearInterval(MP.helloTimer); clearTimeout(MP.brokerTimer);
}
function mpDestroyPeer() {
  const peer = MP.peer;
  MP.peer = null;
  if (peer) { try { peer.destroy(); } catch (e) { /* ignore */ } }
}
function mpBrokerReconnect(peer) {
  // Broker socket dropped: existing WebRTC links stay up, but nobody new
  // can join until we re-register. Retry with backoff; the peer 'open'
  // handler (guarded to run setup only once) clears the status.
  if (!peer || peer.destroyed || MP.peer !== peer || MP.leaving) return;
  clearTimeout(MP.brokerTimer);
  MP.brokerTimer = setTimeout(() => {
    if (!MP.active || MP.peer !== peer || peer.destroyed || MP.leaving) return;
    if (!peer.disconnected) return; // already back
    if (MP.brokerTries >= 10) {
      mpSetStatus("Still can't reach the signaling broker — connected players stay in, but new players can't join until it reconnects. Check the host connection.", "bad");
      return;
    }
    MP.brokerTries++;
    try { peer.reconnect(); } catch (e) { /* retry below */ }
    mpBrokerReconnect(peer);
  }, MP.brokerTries === 0 ? 600 : 3000);
}
function mpCreateRoom() {
  if (MP.active || MP.creating || MP.joining) return;
  MP.settings.mapId = settings.mapId;
  if (!mpPeerAvailable()) {
    mpSetStatus("Multiplayer needs WebRTC, which this browser/embedding does not provide. Open the downloaded game file in Chrome or Edge and create the room there.", "bad");
    return;
  }
  settings.callsign = $("callsign").value.trim() || "Commander";
  saveSettings();
  MP.lastAction = "create";
  MP.settings = { teams: true, autoBalance: true, aiFill: true, aiCount: 4,
    aiDiff: settings.difficulty, killTarget: 30, mapId: settings.mapId };
  MP.creating = true; MP.createAttempts = 0;
  mpSetStatus("Creating room…");
  mpRenderRoom();
  mpTryCreate();
}
function mpTryCreate() {
  const code = mpGenCode();
  let peer;
  try { peer = new window.Peer("normandy-tank-" + code, mpPeerOptions()); }
  catch (e) {
    MP.creating = false;
    mpSetStatus("Couldn't start multiplayer in this browser (" + (e.message || e) + "). Try Chrome or Edge.", "bad");
    mpRenderRoom();
    return;
  }
  MP.peer = peer;
  let opened = false;
  peer.on("open", () => {
    MP.brokerTries = 0;
    if (opened) {
      // Broker reconnect re-emits 'open'. NEVER reset the roster here:
      // doing so orphaned every connected guest and reused guest ids,
      // so the room broke for everyone beyond the host.
      if (MP.active && MP.role === "host") {
        mpSetStatus("Reconnected ✓ Room " + MP.code + " is open again — Players " +
          MP.players.length + "/" + MP_MAX_HUMANS + ", friends can join.", "good");
        mpBroadcastLobby();
      }
      return;
    }
    opened = true;
    MP.creating = false;
    MP.active = true; MP.role = "host"; MP.code = code; MP.phase = "lobby";
    MP.myId = "host"; MP.guestSeq = 0;
    MP.settings.aiDiff = settings.difficulty;
    MP.players = [{ id: "host", name: mpMyName(), tankId: settings.tankId, team: settings.team, ready: true, host: true, ping: null }];
    mpRememberCode(code);
    mpSetStatus("Room ready ✓ Waiting for friends — share the code or invite (up to " + MP_MAX_HUMANS + " players).", "good");
    mpRenderRoom();
  });
  peer.on("connection", (conn) => mpHostOnConn(conn));
  peer.on("disconnected", () => {
    if (MP.active && MP.role === "host") {
      mpSetStatus("Lost contact with the signaling broker — reconnecting… (players already connected stay in; new joins pause until it is back)", "bad");
      MP.brokerTries = 0;
      mpBrokerReconnect(peer);
    }
  });
  peer.on("error", (err) => {
    const type = err && err.type ? err.type : "";
    if (type === "unavailable-id" && MP.creating && MP.createAttempts < 8) {
      MP.createAttempts++;
      try { peer.destroy(); } catch (e) { /* ignore */ }
      mpTryCreate();
      return;
    }
    if (MP.active && MP.role === "host") {
      // e.g. broker socket error mid-room: keep the room, re-register.
      if (type === "network" || type === "socket-error" || type === "socket-closed" ||
          type === "server-error" || type === "unavailable-id") {
        mpSetStatus("Signaling hiccup (" + type + ") — reconnecting so new players can join…", "bad");
        mpBrokerReconnect(peer);
      }
      return;
    }
    if (!MP.active) {
      MP.creating = false;
      mpDestroyPeer();
      mpSetStatus(mpBrokerErrorText(type, err), "bad");
      mpRenderRoom();
    }
  });
}
function mpBrokerErrorText(type, err) {
  if (type === "network" || type === "server-error" || type === "socket-error" || type === "socket-closed") {
    return "Couldn't reach the multiplayer signaling broker — check your internet connection and try again. Solo modes still work offline.";
  }
  if (type === "browser-incompatible") return "This browser does not support WebRTC multiplayer. Use Chrome or Edge.";
  if (type === "peer-unavailable") return "Room not found — check the code, and make sure the host still has the room open.";
  return "Multiplayer connection error" + (type ? " (" + type + ")" : "") + (err && err.message ? ": " + err.message : "") + ". Check your internet and try again.";
}
function mpJoinRoom() {
  if (MP.active || MP.creating || MP.joining) return;
  const code = ($("mpJoinCode").value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length < 4) { mpSetStatus("Enter the room code your friend shared (5 letters).", "bad"); return; }
  if (!mpPeerAvailable()) {
    mpSetStatus("Multiplayer needs WebRTC, which this browser/embedding does not provide. Open the downloaded game file in Chrome or Edge and join there.", "bad");
    return;
  }
  settings.callsign = $("callsign").value.trim() || "Commander";
  saveSettings();
  MP.lastAction = "join";
  MP.view = "join";
  MP.joinCode = code;
  MP.joinAttempt = 0;
  mpRememberCode(code);
  MP.joining = true;
  mpJoinAttempt(code, false);
}
function mpJoinAttempt(code, relayOnly) {
  MP.joinAttempt++;
  mpSetStatus(relayOnly
    ? "Direct connection didn't get through — retrying room " + code + " via relay server…"
    : "Joining room " + code + "…");
  mpRenderRoom();
  let peer;
  try { peer = new window.Peer(mpPeerOptions(relayOnly)); }
  catch (e) {
    MP.joining = false;
    mpSetStatus("Couldn't start multiplayer in this browser (" + (e.message || e) + "). Try Chrome or Edge.", "bad");
    mpRenderRoom();
    return;
  }
  MP.peer = peer;
  let welcomed = false, settled = false;
  const failAttempt = (reason) => {
    if (settled || welcomed || MP.active) return;
    settled = true;
    clearTimeout(MP.joinTimer); clearInterval(MP.helloTimer);
    if (MP.peer === peer) mpDestroyPeer();
    if (MP.joinAttempt < 2) {
      // One automatic retry, forced through the TURN relay: this is the
      // path that works on mobile data / strict NAT where direct fails.
      setTimeout(() => { if (MP.joining && !MP.active) mpJoinAttempt(code, true); },
        reason === "peer-unavailable" ? 1200 : 300);
      if (reason === "peer-unavailable") {
        mpSetStatus("Room " + code + " not found yet — the host may be reconnecting. Retrying via relay…");
        mpRenderRoom();
      }
      return;
    }
    MP.joining = false;
    mpSetStatus(reason === "peer-unavailable"
      ? "Room not found — check the code " + code + ", and make sure the host still has the room open (host tab active), then tap Try again."
      : "Couldn't connect to room " + code + " even via relay. Your network may block WebRTC — try switching Wi-Fi/mobile data, make sure the host tab is open, then tap Try again.", "bad");
    mpRenderRoom();
  };
  MP.joinTimer = setTimeout(() => failAttempt("timeout"), 18000);
  let opened = false;
  peer.on("open", () => {
    MP.brokerTries = 0;
    if (opened) {
      // Broker reconnect: do NOT open a second connection / duplicate hello.
      if (MP.active && MP.role === "guest" && MP.phase === "lobby") {
        mpSetStatus("Reconnected ✓ Joined room " + MP.code + " — tap Ready and wait for the host.", "good");
        mpRenderRoom();
      }
      return;
    }
    opened = true;
    const conn = peer.connect("normandy-tank-" + code, {
      reliable: true, serialization: "json",
      metadata: { game: "normandy-tank", v: MP_VERSION },
    });
    MP.hostConn = conn;
    const sendHello = () => mpSend(conn, { t: "hello", v: MP_VERSION, clientId: MP.clientId,
      name: mpMyName(), tankId: settings.tankId, team: settings.team });
    conn.on("open", () => {
      sendHello();
      // Resend until welcomed: a single lost hello must not strand a joiner.
      clearInterval(MP.helloTimer);
      MP.helloTimer = setInterval(() => { if (!welcomed && !MP.active) sendHello(); }, 2500);
    });
    conn.on("data", (msg) => {
      if (msg && (msg.t === "welcome" || msg.t === "error")) {
        welcomed = msg.t === "welcome";
        settled = true;
        clearTimeout(MP.joinTimer); clearInterval(MP.helloTimer);
      }
      mpGuestOnData(msg);
    });
    conn.on("close", () => { if (MP.hostConn === conn) mpGuestConnClosed(); });
    conn.on("error", () => { if (MP.hostConn === conn && MP.active) mpGuestConnClosed(); });
    // Surface ICE failure fast instead of waiting out the join timer.
    try {
      const pc = conn.peerConnection;
      if (pc && pc.addEventListener) pc.addEventListener("iceconnectionstatechange", () => {
        if (pc.iceConnectionState === "failed") failAttempt("ice-failed");
      });
    } catch (e) { /* diagnostics only */ }
  });
  peer.on("disconnected", () => {
    if (MP.active && MP.role === "guest") {
      if (MP.phase === "lobby") mpSetStatus("Lost contact with the signaling broker — reconnecting… (you stay in the room)", "bad");
      MP.brokerTries = 0;
      mpBrokerReconnect(peer);
    }
  });
  peer.on("error", (err) => {
    const type = err && err.type ? err.type : "";
    if (settled && !MP.active) return; // stale peer from a previous attempt
    if (MP.active) {
      if (type === "network" || type === "socket-error" || type === "socket-closed" || type === "server-error") {
        mpBrokerReconnect(peer);
      }
      return;
    }
    if (!welcomed) {
      if (type === "peer-unavailable") { failAttempt("peer-unavailable"); return; }
      settled = true;
      clearTimeout(MP.joinTimer); clearInterval(MP.helloTimer);
      MP.joining = false;
      if (MP.peer === peer) mpDestroyPeer();
      mpSetStatus(mpBrokerErrorText(type, err), "bad");
      mpRenderRoom();
    }
  });
}
function mpLeaveRoom() {
  if (!MP.active && !MP.peer) return;
  MP.leaving = true;
  const wasHost = MP.role === "host";
  if (wasHost) mpBroadcast({ t: "hostLeft" });
  else if (MP.hostConn) mpSend(MP.hostConn, { t: "leave" });
  const peer = MP.peer;
  setTimeout(() => { try { if (peer) peer.destroy(); } catch (e) { /* ignore */ } }, 180);
  MP.peer = null;
  mpResetNetState();
  MP.view = "choice";
  mpSetStatus(wasHost ? "Room closed." : "You left the room.");
  mpRenderRoom();
}
function mpGuestConnClosed() {
  if (MP.leaving || !MP.active) return;
  const inBattle = G.screen === "battle";
  mpDestroyPeer();
  mpResetNetState();
  MP.view = "choice";
  mpSetStatus("The host left or the connection dropped. Create or join a room to play again.", "bad");
  if (inBattle) quitToLobby();
  showScreen("mp");
  mpRenderRoom();
}

/* ---------- host: guest connections ---------- */
function mpSanitizeName(name, taken) {
  let n = String(name || "Commander").trim().slice(0, 18) || "Commander";
  if (taken && taken.has(n.toLowerCase())) {
    let i = 2;
    while (taken.has((n + " (" + i + ")").toLowerCase())) i++;
    n = n + " (" + i + ")";
  }
  return n;
}
function mpHostOnConn(conn) {
  let playerId = null;
  conn.on("data", (msg) => {
    if (!msg || typeof msg !== "object") return;
    if (msg.t === "hello") {
      if (playerId) return;
      if (msg.v !== MP_VERSION) {
        mpSend(conn, { t: "error", message: "Version mismatch — ask the host for the latest game file, then join again." });
        setTimeout(() => { try { conn.close(); } catch (e) { /* ignore */ } }, 200);
        return;
      }
      // Same device rejoining (retry / reconnect): reuse its slot instead
      // of counting a phantom extra player toward the cap.
      const existing = msg.clientId
        ? MP.players.find((pl) => !pl.host && pl.clientId === msg.clientId) : null;
      if (!existing && MP.players.length >= MP_MAX_HUMANS) {
        mpSend(conn, { t: "error", message: "Room full (" + MP_MAX_HUMANS + "/" + MP_MAX_HUMANS +
          ") — that room already has " + MP_MAX_HUMANS + " players. Ask the host to tell you when a slot frees up, then tap Try again." });
        setTimeout(() => { try { conn.close(); } catch (e) { /* ignore */ } }, 200);
        return;
      }
      let player;
      if (existing) {
        player = existing;
        playerId = player.id;
        const oldConn = MP.conns.get(playerId);
        player.name = mpSanitizeName(msg.name,
          new Set(MP.players.filter((pl) => pl.id !== playerId).map((pl) => pl.name.toLowerCase())));
        player.tankId = tankById(msg.tankId).id;
        if (MP.phase === "lobby") player.team = msg.team === "red" ? "red" : "blue";
        player.lastSeen = performance.now();
        MP.conns.set(playerId, conn);
        if (oldConn && oldConn !== conn) { try { oldConn.close(); } catch (e) { /* ignore */ } }
      } else {
        playerId = "g" + (++MP.guestSeq);
        const taken = new Set(MP.players.map((pl) => pl.name.toLowerCase()));
        player = {
          id: playerId, clientId: msg.clientId || null,
          name: mpSanitizeName(msg.name, taken),
          tankId: tankById(msg.tankId).id,
          team: msg.team === "red" ? "red" : "blue",
          ready: false, host: false, ping: null, lastSeen: performance.now(),
        };
        MP.players.push(player);
        MP.conns.set(playerId, conn);
      }
      mpSend(conn, { t: "welcome", yourId: playerId, lobby: mpLobbyState() });
      if (MP.phase === "match" || MP.phase === "ended") {
        // late join straight into the running match (rejoin reuses its tank)
        if (!MP.entities.some((e) => e.id === playerId)) mpHostAddEntityForPlayer(player);
        else {
          const ent = MP.entities.find((e) => e.id === playerId);
          ent.human = true; ent.isAI = false; ent.name = player.name;
          ent.input = mpZeroInput(); ent.lastInputAt = performance.now();
        }
        mpSend(conn, mpStartMessageFor(playerId));
        if (MP.phase === "ended" && MP.endInfo) mpSend(conn, { t: "end", end: MP.endInfo });
        mpFeed("🌐 " + player.name + " joined the battle! Players " + MP.players.length + "/" + MP_MAX_HUMANS);
      } else {
        mpSetStatus(player.name + " joined the room — Players " + MP.players.length + "/" + MP_MAX_HUMANS + ".", "good");
      }
      mpBroadcastLobby();
      return;
    }
    if (!playerId) return;
    mpHostOnGuestData(playerId, conn, msg);
  });
  const gone = () => {
    if (playerId && MP.conns.get(playerId) === conn) mpHostRemovePlayer(playerId);
  };
  conn.on("close", gone);
  conn.on("error", gone);
}
function mpHostRemovePlayer(playerId) {
  const idx = MP.players.findIndex((pl) => pl.id === playerId);
  if (idx < 0) return;
  const player = MP.players[idx];
  MP.players.splice(idx, 1);
  MP.conns.delete(playerId);
  MP.rematchReqs.delete(playerId);
  if (MP.phase === "match" || MP.phase === "ended") {
    const ent = MP.entities.find((e) => e.id === playerId);
    if (ent) {
      if (MP.settings.aiFill && MP.phase === "match") {
        ent.human = false; ent.isAI = true;
        ent.name = player.name + " (AI)";
        ent.input = mpZeroInput();
        mpFeed("🌐 " + player.name + " disconnected — AI has taken over their tank.");
      } else {
        MP.entities = MP.entities.filter((e) => e.id !== playerId);
        mpFeed("🌐 " + player.name + " left the battle.");
      }
    }
  } else {
    mpSetStatus(player.name + " left the room.");
  }
  mpBroadcastLobby();
}
function mpHostOnGuestData(playerId, conn, msg) {
  const player = MP.players.find((pl) => pl.id === playerId);
  if (!player) return;
  player.lastSeen = performance.now();
  switch (msg.t) {
    case "update": {
      if (MP.phase === "lobby") {
        const taken = new Set(MP.players.filter((pl) => pl.id !== playerId).map((pl) => pl.name.toLowerCase()));
        player.name = mpSanitizeName(msg.name, taken);
        player.tankId = tankById(msg.tankId).id;
        player.team = msg.team === "red" ? "red" : "blue";
      }
      player.ready = !!msg.ready;
      mpBroadcastLobby();
      break;
    }
    case "input": {
      const ent = MP.entities.find((e) => e.id === playerId);
      if (ent && ent.human) {
        ent.input = mpSanitizeInput(msg.input);
        ent.lastInputAt = performance.now();
        ent.squadCmd = ent.input.squad || "attack";
      }
      break;
    }
    case "ping":
      mpSend(conn, { t: "pong", at: msg.at });
      break;
    case "pong":
      player.ping = Math.max(0, performance.now() - (msg.at || performance.now()));
      if (MP.phase === "lobby" && performance.now() - MP.lastLobbyBroadcast > 1800) mpBroadcastLobby();
      break;
    case "leave":
      mpHostRemovePlayer(playerId);
      try { conn.close(); } catch (e) { /* ignore */ }
      break;
    case "rematchReq": {
      MP.rematchReqs.add(playerId);
      const names = [...MP.rematchReqs].map((id) => {
        const pl = MP.players.find((x) => x.id === id);
        return pl ? pl.name : "A guest";
      });
      $("endNote").textContent = "↻ " + names.join(", ") + " want" + (names.length > 1 ? "" : "s") + " a rematch — press Rematch to start again.";
      break;
    }
    case "toLobbyReq":
      mpHostToLobby();
      break;
  }
}

/* ---------- guest: host messages ---------- */
function mpGuestOnData(msg) {
  if (!msg || typeof msg !== "object") return;
  switch (msg.t) {
    case "welcome": {
      clearTimeout(MP.joinTimer); clearInterval(MP.helloTimer);
      MP.joining = false;
      MP.active = true; MP.role = "guest"; MP.myId = msg.yourId;
      MP.phase = "lobby";
      mpApplyLobby(msg.lobby);
      const me = mpLocalPlayer();
      if (me) { settings.team = me.team; settings.tankId = me.tankId; renderLobby(); }
      mpRememberCode(MP.code);
      mpSetStatus("Connected ✓ Joined room " + MP.code + " — Players " + MP.players.length + "/" + MP_MAX_HUMANS + ". Tap Ready and wait for the host.", "good");
      mpRenderRoom();
      break;
    }
    case "lobby":
      mpApplyLobby(msg.lobby);
      break;
    case "start":
      mpGuestStart(msg);
      break;
    case "snap":
      mpGuestOnSnapshot(msg);
      break;
    case "ev":
      mpApplyEvent(msg);
      break;
    case "end":
      mpApplyEnd(msg.end);
      break;
    case "toLobby":
      mpReturnToRoomLobby();
      break;
    case "hostLeft":
      mpGuestConnClosed();
      break;
    case "error": {
      clearTimeout(MP.joinTimer); clearInterval(MP.helloTimer);
      const code = MP.joinCode || MP.code;
      MP.joining = false;
      mpDestroyPeer();
      mpResetNetState();
      MP.view = "join";
      if (code) $("mpJoinCode").value = code;
      mpSetStatus(msg.message || "Couldn't join that room.", "bad");
      mpRenderRoom();
      break;
    }
    case "ping":
      if (MP.hostConn) mpSend(MP.hostConn, { t: "pong", at: msg.at });
      break;
    case "pong": {
      MP.pingMs = Math.max(0, performance.now() - (msg.at || performance.now()));
      const me = mpLocalPlayer();
      if (me) me.ping = MP.pingMs;
      break;
    }
  }
}
function mpApplyEvent(ev) {
  if (ev.evId != null) { /* dedupe: never apply a damage/kill event twice */
    if (MP.seenEv.has(ev.evId)) return;
    MP.seenEv.add(ev.evId);
    if (MP.seenEv.size > 400) MP.seenEv = new Set([...MP.seenEv].slice(-200));
  }
  const p = G.player;
  switch (ev.kind) {
    case "feed": say(ev.text); break;
    case "banner": showBanner(ev.text); break;
    case "hit":
      if (p) {
        p.shake = Math.min(10, p.shake + (REDUCED_MOTION ? 1.5 : 5));
        floatText(p.x, p.y - 30, ev.special ? "🟣 AP-X -" + ev.dmg + " (50% HP)" :
          "-" + ev.dmg + (ev.crit ? " CRIT!" : ""), ev.special ? "#d9c2ff" : ev.crit ? "#ff8a5c" : "#ffd9a8");
        if (ev.fromX != null) { G.hitDirAngle = Math.atan2(ev.fromY - p.y, ev.fromX - p.x); G.hitDirUntil = performance.now() + 1500; G.hitCrit = !!ev.crit; }
        G.dmgFlashUntil = performance.now() + 420;
      }
      sfx.hit(ev.crit);
      rumbleHit(ev.dmg, ev.crit);
      break;
    case "shot":
      if (ev.ownerId !== MP.myId) {
        sfx.shoot(ev.x, ev.y, ev.cal, false);
        muzzleFlash(ev.x, ev.y, ev.angle || 0, 1);
      }
      break;
    case "boom":
      sfx.explosion(ev.x, ev.y, true);
      explode(ev.x, ev.y, true, { kind: "silent" });
      break;
    case "ko":
      if (p) {
        if (!ev.crater) explode(p.x, p.y, true, ev.mine ? { kind: "mine" } : undefined);
        if (ev.mine) { p.tossAt = performance.now(); p.tossDir = Math.random() < 0.5 ? -1 : 1; }
        if (ev.crater) { p.falling = true; p.fallT = 0.85; p.deathCause = "crater"; sfx.craterFall(p.x, p.y); }
      }
      killFeedPush(ev.crater ? "☠ CRATER KILL — you fell into the pit" :
        ev.mine ? "💣 MINE KILL — your tank was smashed" :
        "☠ Your tank was knocked out", ev.crater ? "crater" : ev.mine);
      if (ev.crater) say("☠ Into the crater! Respawn in exactly 3.0s at a safe spawn.");
      rumbleKnockout();
      break;
    case "kill":
      G.hitMarkerUntil = performance.now() + 350; G.hitMarkerKill = true;
      say(ev.crater ? "☠ CRATER KILL — " + ev.victim + " went into the pit!" :
        ev.mine ? "💣 MINE KILL — " + ev.victim + " smashed!" :
        ev.special ? "🟣 AP-X KILL — " + ev.victim + " knocked out!" :
        "💥 You knocked out " + ev.victim + "!");
      onPlayerKill(ev.victim, { mine: !!ev.mine, crater: !!ev.crater, special: !!ev.special });
      if (ev.mine) unlock("miner");
      break;
    case "track":
      if (p) { sfx.trackBreak(p.x, p.y); floatText(p.x, p.y - 46, "⛓ TRACK DESTROYED", "#ffb45a", 17); }
      say("⛓ Your track is destroyed — press R / X / REPAIR to repair (3.0s, standing still; a hit interrupts).");
      rumbleHit(60, true);
      break;
    case "repairDone":
      sfx.repairDone();
      say("⛓ Tracks repaired — full mobility restored!");
      break;
    case "repairInterrupt":
      sfx.repairInterrupt();
      say("🔧 Track repair interrupted — press R / X / REPAIR to restart the 3.0s repair.");
      break;
    case "hitmarker":
      G.hitMarkerUntil = performance.now() + 350; G.hitMarkerKill = !!ev.kill;
      if (ev.text && p) floatText(ev.x, ev.y, ev.text, ev.color || "#fff");
      break;
    case "heal":
      say(ev.text);
      if (ev.text && ev.text.includes("Supply")) sfx.resupply(); else sfx.heal();
      break;
    case "ammo":
      G.ammoType = ev.ammoType;
      say(ev.text);
      break;
    case "destroyed":
      G.matchDestroyed++;
      if (G.matchDestroyed >= 5) unlock("demolition");
      gainXp(8);
      break;
  }
}

/* ---------- ping loop ---------- */
setInterval(() => {
  if (!MP.active) return;
  const now = performance.now();
  if (MP.role === "host") {
    // A guest whose device vanished (no close event) must not hold a
    // slot forever. Pong replies are event-driven, so even a hidden
    // lobby tab stays "seen"; 60s of total silence means it is gone.
    for (const pl of MP.players.slice()) {
      if (!pl.host && pl.lastSeen && now - pl.lastSeen > 60000) {
        mpHostRemovePlayer(pl.id);
        if (MP.phase === "lobby") mpSetStatus(pl.name + " timed out and left the room — Players " +
          MP.players.length + "/" + MP_MAX_HUMANS + ".");
      }
    }
  }
  if (now - MP.lastPingAt < 1900) return;
  MP.lastPingAt = now;
  if (MP.role === "host") {
    for (const conn of MP.conns.values()) mpSend(conn, { t: "ping", at: now });
  } else if (MP.hostConn) {
    mpSend(MP.hostConn, { t: "ping", at: now });
  }
}, 700);
window.addEventListener("beforeunload", () => {
  if (!MP.active) return;
  try {
    if (MP.role === "host") mpBroadcast({ t: "hostLeft" });
    else if (MP.hostConn) mpSend(MP.hostConn, { t: "leave" });
  } catch (e) { /* ignore */ }
});

/* ---------- match setup (shared world reset) ---------- */
function mpZeroInput() {
  return { throttle: 0, turn: 0, boost: false, joyX: 0, joyY: 0, joyActive: false,
    chase: 0, turret: 0, fire: false, ammoType: "ap", mineSeq: 0, repair: false, squad: "attack",
    smokeSeq: 0, smokeAim: 0, smokeDist: 380, trackArmed: false };
}
function mpSanitizeInput(inp) {
  const z = mpZeroInput();
  if (!inp || typeof inp !== "object") return z;
  const num = (v, a, b) => clamp(Number.isFinite(+v) ? +v : 0, a, b);
  z.throttle = num(inp.throttle, -1, 1);
  z.turn = num(inp.turn, -1, 1);
  z.boost = !!inp.boost;
  z.joyX = num(inp.joyX, -1, 1); z.joyY = num(inp.joyY, -1, 1);
  z.joyActive = !!inp.joyActive;
  z.chase = num(inp.chase, -20, 20);
  z.turret = num(inp.turret, -20, 20);
  z.fire = !!inp.fire;
  z.ammoType = ["ap", "he", "smoke", "special"].includes(inp.ammoType) ? inp.ammoType : "ap";
  z.mineSeq = Math.max(0, Math.floor(+inp.mineSeq || 0));
  z.smokeSeq = Math.max(0, Math.floor(+inp.smokeSeq || 0));
  z.smokeAim = num(inp.smokeAim, -20, 20);
  z.smokeDist = num(inp.smokeDist, 170, 560);
  z.trackArmed = !!inp.trackArmed;
  z.repair = !!inp.repair;
  z.squad = ["follow", "defend", "attack"].includes(inp.squad) ? inp.squad : "attack";
  return z;
}
function mpResetWorld() {
  const now = performance.now();
  G.mode = "classic";
  G.difficulty = MP.settings.aiDiff;
  G.DIFF = MP_DIFFS[MP.settings.aiDiff] || MP_DIFFS.normal;
  G.destroyedObstacles = new Set(); G.destroyedTrees = new Set();
  G.obstacleHp = OBSTACLES.map((o) => OBSTACLE_HP[o.kind]);
  G.treeHp = TREES.map(() => TREE_HP);
  G.barrels = CURMAP.barrels.map((pt) => ({ x: pt[0], y: pt[1], hp: 30, dead: false }));
  G.mines = []; G.smokes = []; G.grenades = []; G.artillery = []; G.supplyDrops = [];
  G.shells = []; G.particles = []; G.floatTexts = []; G.trackMarks = [];
  G.scorch = []; G.flashes = []; G.shockwaves = []; G.hitDirUntil = 0; G.dmgFlashUntil = 0;
  G.ammo = Object.assign({}, AMMO_MAX); G.ammoType = "ap"; G.mineCount = 5;
  G.domScore = { red: 0, blue: 0 }; G.heistScore = { red: 0, blue: 0 }; G.score = { red: 0, blue: 0 };
  G.playerCarrying = false;
  G.zoneState = ZONES.map(() => ({ progress: 0, owner: null, tick: 0 }));
  G.crates = []; G.trucks = [];
  G.shrink = { cx: CURMAP.shrinkCenter[0], cy: CURMAP.shrinkCenter[1], r: 1500, targetR: 1500, nextAt: now + 35000 };
  G.wave = 0; G.waveQueue = 0; G.survivalKills = 0; G.bossLives = 3;
  G.structures = CURMAP.ambientStructures.map((st) => Object.assign({}, st));
  G.kits = KIT_SPOTS.slice(0, 3).map((pt, i) => ({ id: i, x: pt[0], y: pt[1], at: now }));
  G.kitRespawns = [];
  G.weather = "clear"; G.radarOutUntil = 0; G.banner = null;
  G.killFeed = []; G.medal = null; G.pings = []; G.killStreak = 0; G.bestStreak = 0;
  G.lastKillAt = 0; G.firstBloodDone = false;
  G.endState = null; G.matchKills = 0; G.matchDestroyed = 0; G.rearCrits = 0;
  G.xpEarned = 0; G.deaths = 0; G.squadCmd = "attack";
  G.lockId = null; G.lockTarget = null; G.aimDist = 430; G.feed = [];
  G.matchStartedAt = now;
  MP.weatherUntil = now + 70000;
  MP.eventAt = now + 50000;
  MP.endAwarded = false; MP.endInfo = null; MP.rematchReqs = new Set();
  MP.mineSeq = 0; MP.smokeSeq = 0; MP.prevFire = false; MP.localCd = null; MP.seenEv = new Set();
  $("endNote").textContent = "";
}
function mpSpawnFor(team, slot, ffaIndex) {
  if (!MP.settings.teams) {
    const sp = MP_FFA_SPAWNS[ffaIndex % MP_FFA_SPAWNS.length];
    return clearSpawn(sp[0], sp[1], 34);
  }
  const base = spawnPoint(team, slot % 3);
  return clearSpawn(base.x + Math.floor(slot / 3) * 70 * (team === "blue" ? 1 : -1),
    base.y + Math.floor(slot / 3) * 60, 34);
}
function mpMakeEntity(opts) {
  const def = tankById(opts.tankId);
  const sp = mpSpawnFor(opts.team, opts.slot || 0, opts.ffaIndex || 0);
  const hull = Math.atan2(800 - sp.y, 1200 - sp.x);
  const maxHp = opts.isAI ? Math.round(def.hp * (MP_DIFFS[MP.settings.aiDiff] || MP_DIFFS.normal).hp) : def.hp;
  return mpInitEntityDrive({
    id: opts.id, name: opts.name, team: opts.team, color: opts.color, def,
    tankId: def.id, human: !!opts.human, isAI: !!opts.isAI,
    x: sp.x, y: sp.y, hull, turret: hull, vx: 0, vy: 0, speed: 0,
    hp: maxHp, maxHp, reload: 1.2 + (opts.slot || 0) * 0.3,
    dead: false, respawnIn: 0, protectUntil: performance.now() + 3000,
    kills: 0, deaths: 0, ammo: Object.assign({}, AMMO_MAX), ammoType: "ap",
    mineCount: 5, input: mpZeroInput(), lastInputAt: performance.now(),
    lastMineSeq: 0, squadCmd: "attack", shake: 0,
    personality: PERSONALITIES[(opts.ffaIndex || opts.slot || 0) % PERSONALITIES.length],
    seed: Math.random() * 10, strafe: (opts.slot || 0) % 2 ? 1 : -1,
    mineCooldown: 18 + Math.random() * 25, scale: 1, boss: false,
    carrying: false, eliminated: false, repairFloatAt: 0,
  });
}
function mpInitEntityDrive(e) { tacInit(e); e.lastSmokeSeq = 0; driveReset(e, e.x, e.y, e.hull); return e; }
function mpSerializeEntity(e, now) {
  const r2 = (v) => Math.round(v * 10) / 10;
  const r3 = (v) => Math.round(v * 1000) / 1000;
  return {
    id: e.id, name: e.name, tankId: e.tankId, team: e.team, color: e.color,
    human: e.human, isAI: e.isAI,
    x: r2(e.x), y: r2(e.y), hull: r3(e.hull), turret: r3(e.turret),
    vx: Math.round(e.vx || 0), vy: Math.round(e.vy || 0),
    hp: Math.max(0, Math.round(e.hp)), maxHp: e.maxHp,
    dead: !!e.dead, respawnIn: Math.round((e.respawnIn || 0) * 10) / 10,
    reload: Math.round((e.reload || 0) * 100) / 100,
    protect: Math.max(0, Math.round(e.protectUntil - now)),
    kills: e.kills, deaths: e.deaths, hidden: !!e.hidden, healing: !!e.healOver,
    trackBroken: !!e.trackBroken, trackSide: e.trackSide || 1,
    repairing: !!e.repairing, repairT: Math.round((e.repairT || 0) * 100) / 100,
    falling: !!e.falling, fallT: Math.round((e.fallT || 0) * 100) / 100,
    deathCause: e.deathCause || null,
    kx: Math.round(e.kx || 0), ky: Math.round(e.ky || 0),
  };
}
function mpEnterBattle() {
  MP.endSoundPlayed = false;
  sfx.beep(true); sfx.horn();
  G.screen = "battle"; G.paused = false;
  $("lobby").classList.add("hidden");
  $("battle").classList.add("on");
  $("endOverlay").classList.remove("on");
  $("pauseOverlay").classList.remove("on");
  $("scoresOverlay").classList.remove("on");
  $("padPanelSlotPause").appendChild($("padPanel"));
  $("touchUI").classList.toggle("on", isTouch());
  resizeCanvas();
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  menuNav.idx = -1;
  updateHud(true);
}
function mpStartMessageFor(playerId) {
  const now = performance.now();
  return {
    t: "start", yourId: playerId, code: MP.code,
    settings: Object.assign({}, MP.settings),
    players: mpLobbyState().players,
    entities: MP.entities.map((e) => mpSerializeEntity(e, now)),
    score: Object.assign({}, G.score),
  };
}

/* ---------- host: start match ---------- */
function mpHostStartMatch(isRematch) {
  if (MP.role !== "host" || !MP.active) return;
  const guests = MP.players.filter((pl) => !pl.host).length;
  if (guests < 1 && mpEffectiveAiCount() <= 0) {
    mpSetStatus("Wait for a friend to join, or turn on AI fill to start against AI.", "bad");
    return;
  }
  settings.callsign = $("callsign").value.trim() || "Commander";
  saveSettings();
  const hostPlayer = MP.players.find((pl) => pl.host);
  if (hostPlayer) { hostPlayer.name = mpMyName(); hostPlayer.tankId = settings.tankId; hostPlayer.team = settings.team; }
  if (MP.settings.teams && MP.settings.autoBalance) {
    // host keeps chosen team, then alternate to keep counts even
    const order = MP.players.slice();
    let blue = 0, red = 0;
    order.forEach((pl, i) => {
      if (i === 0) { if (pl.team === "red") red++; else blue++; return; }
      pl.team = blue <= red ? "blue" : "red";
      if (pl.team === "blue") blue++; else red++;
    });
    if (hostPlayer) settings.team = hostPlayer.team;
  }
  setMap(MP.settings.mapId || settings.mapId);
  mpResetWorld();
  MP.phase = "match";
  MP.entities = [];
  const teamSlots = { blue: 0, red: 0 };
  MP.players.forEach((pl, i) => {
    const slot = MP.settings.teams ? teamSlots[pl.team]++ : i;
    MP.entities.push(mpMakeEntity({
      id: pl.id, name: pl.name, tankId: pl.tankId, team: pl.team,
      color: MP.settings.teams ? TEAM_COLORS[pl.team] : MP_FFA_COLORS[i % MP_FFA_COLORS.length],
      human: true, isAI: false, slot, ffaIndex: i,
    }));
  });
  const aiToAdd = mpEffectiveAiCount(); // AI only fills remaining tank slots
  if (aiToAdd > 0) {
    const aiNames = ["Sgt. Miller","Lt. Weber","Cpl. Dawson","Sgt. Braun","Pvt. Ryan","Cpl. Vogel","Cpl. Novak","Lt. Fischer","Maj. Hartmann","Sgt. Kruger"];
    for (let i = 0; i < aiToAdd; i++) {
      let team = "red";
      if (MP.settings.teams) {
        const blueCount = MP.entities.filter((e) => e.team === "blue").length;
        const redCount = MP.entities.filter((e) => e.team === "red").length;
        team = blueCount <= redCount ? "blue" : "red";
      }
      const slot = MP.settings.teams ? teamSlots[team]++ : MP.entities.length;
      const tankPool = MP.settings.teams ? BOT_TANKS[team] : TANKS.map((t) => t.id);
      MP.entities.push(mpMakeEntity({
        id: "ai" + (i + 1), name: aiNames[i % aiNames.length],
        tankId: tankPool[i % tankPool.length], team,
        color: MP.settings.teams ? TEAM_COLORS[team] : MP_FFA_COLORS[(MP.players.length + i) % MP_FFA_COLORS.length],
        human: false, isAI: true, slot, ffaIndex: MP.players.length + i,
      }));
    }
  }
  const me = MP.entities.find((e) => e.id === "host");
  G.team = MP.settings.teams ? me.team : "blue";
  G.enemy = G.team === "blue" ? "red" : "blue";
  G.tank = me.def; G.callsign = me.name;
  G.player = me;
  G.bots = MP.entities.filter((e) => e.id !== "host");
  MP.viewEntities = MP.entities;
  G.chaseAngle = me.hull;
  MP.localTurret = me.turret;
  MP.lastSnapSent = 0;
  for (const pl of MP.players) {
    if (!pl.host) mpSendToPlayer(pl.id, mpStartMessageFor(pl.id));
  }
  mpEnterBattle();
  mpFeed((isRematch ? "↻ Rematch! " : "🌐 Match started! ") +
    (MP.settings.teams
      ? "Teams — BLUE vs RED, first team to " + MP.settings.killTarget + " kills wins."
      : "Free-for-all — first tank to " + MP.settings.killTarget + " kills wins."));
  if (!activePad) say("Tip: click the battlefield, then press A on your controller to connect it.");
  mpBroadcastLobby();
}
function mpHostAddEntityForPlayer(player) {
  if (MP.entities.length >= MP_MAX_TANKS) {
    // At the tank cap a late human takes over an AI tank (AI yields),
    // preferring the team with fewer humans so teams stay balanced.
    const ai = MP.entities.filter((e) => e.isAI && !e.human);
    if (ai.length) {
      let ent = ai[0];
      if (MP.settings.teams) {
        const hum = (t) => MP.entities.filter((e) => e.human && e.team === t).length;
        const wantTeam = hum("blue") <= hum("red") ? "blue" : "red";
        ent = ai.find((e) => e.team === wantTeam) || ai[0];
        player.team = ent.team;
      }
      const def = tankById(player.tankId);
      const hpRatio = ent.maxHp ? Math.max(0.25, ent.hp / ent.maxHp) : 1;
      ent.id = player.id; ent.name = player.name;
      ent.human = true; ent.isAI = false; ent.def = def; ent.tankId = def.id;
      ent.maxHp = def.hp; ent.hp = Math.round(def.hp * hpRatio);
      ent.color = MP.settings.teams ? TEAM_COLORS[ent.team]
        : MP_FFA_COLORS[Math.max(0, MP.players.indexOf(player)) % MP_FFA_COLORS.length];
      ent.kills = 0; ent.deaths = 0; ent.ammo = Object.assign({}, AMMO_MAX);
      ent.mineCount = 5; ent.input = mpZeroInput(); ent.lastInputAt = performance.now();
      ent.protectUntil = performance.now() + 3000; ent.dead = false; ent.respawnIn = 0;
      MP.viewEntities = MP.entities;
      G.bots = MP.entities.filter((e) => e.id !== "host");
      return ent;
    }
  }
  const i = MP.entities.filter((e) => e.human).length;
  const slot = MP.settings.teams
    ? MP.entities.filter((e) => e.team === player.team).length : MP.entities.length;
  const ent = mpMakeEntity({
    id: player.id, name: player.name, tankId: player.tankId, team: player.team,
    color: MP.settings.teams ? TEAM_COLORS[player.team]
      : MP_FFA_COLORS[Math.max(0, MP.players.indexOf(player)) % MP_FFA_COLORS.length],
    human: true, isAI: false, slot, ffaIndex: MP.entities.length,
  });
  ent.kills = 0;
  MP.entities.push(ent);
  MP.viewEntities = MP.entities;
  G.bots = MP.entities.filter((e) => e.id !== "host");
  return ent;
}

/* ---------- guest: start + snapshots ---------- */
function mpViewEntityFrom(data, now) {
  const def = tankById(data.tankId);
  return mpInitViewDrive({
    id: data.id, name: data.name, team: data.team, color: data.color, def,
    tankId: def.id, human: !!data.human, isAI: !!data.isAI,
    x: data.x, y: data.y, hull: data.hull, turret: data.turret,
    vx: data.vx || 0, vy: data.vy || 0, speed: 0,
    hp: data.hp, maxHp: data.maxHp, reload: data.reload || 0,
    dead: !!data.dead, respawnIn: data.respawnIn || 0,
    protectUntil: now + (data.protect || 0),
    kills: data.kills || 0, deaths: data.deaths || 0,
    personality: "tactical", scale: 1, boss: false, carrying: false, hidden: !!data.hidden,
    eliminated: false, shake: 0,
    trackBroken: !!data.trackBroken, trackSide: data.trackSide || 1,
    repairing: !!data.repairing, repairT: data.repairT || 0,
    falling: !!data.falling, fallT: data.fallT || 0, deathCause: data.deathCause || null,
    kx: data.kx || 0, ky: data.ky || 0,
  });
}
function mpInitViewDrive(v) { tacInit(v); driveReset(v, v.x, v.y, v.hull); return v; }
function mpGuestStart(msg) {
  MP.endSoundPlayed = false;
  MP.myId = msg.yourId || MP.myId;
  MP.code = msg.code || MP.code;
  MP.settings = Object.assign({}, MP.settings, msg.settings || {});
  if (Array.isArray(msg.players)) MP.players = msg.players;
  const me = mpLocalPlayer();
  if (MP.settings.mapId && MAPS[MP.settings.mapId]) {
    settings.mapId = MP.settings.mapId;
    setMap(settings.mapId);
  }
  mpResetWorld();
  MP.phase = "match";
  const now = performance.now();
  MP.viewMap = new Map();
  MP.viewEntities = (msg.entities || []).map((data) => {
    const v = mpViewEntityFrom(data, now);
    MP.viewMap.set(v.id, v);
    return v;
  });
  const myView = MP.viewMap.get(MP.myId);
  G.team = MP.settings.teams && me ? me.team : (myView ? myView.team : "blue");
  if (!MP.settings.teams) G.team = myView ? myView.team : "blue";
  G.enemy = G.team === "blue" ? "red" : "blue";
  G.tank = myView ? myView.def : tankById(settings.tankId);
  G.callsign = me ? me.name : mpMyName();
  if (me) { settings.team = me.team; settings.tankId = me.tankId; }
  G.player = myView || mpViewEntityFrom({ id: MP.myId, name: G.callsign, tankId: G.tank.id, team: G.team, x: 400, y: 600, hull: 0, turret: 0, hp: G.tank.hp, maxHp: G.tank.hp }, now);
  MP.viewMap.set(MP.myId, G.player);
  if (!MP.viewEntities.includes(G.player)) MP.viewEntities.push(G.player);
  G.bots = MP.viewEntities.filter((e) => e.id !== MP.myId);
  G.score = Object.assign({ red: 0, blue: 0 }, msg.score || {});
  G.chaseAngle = G.player.hull;
  MP.localTurret = G.player.turret;
  MP.pred = driveReset({ x: G.player.x, y: G.player.y, hull: G.player.hull, speed: 0 }, G.player.x, G.player.y, G.player.hull);
  MP.snapPrev = null; MP.snapCurr = null;
  MP.lastInputSent = 0;
  mpEnterBattle();
  say("🌐 Match started — " + (MP.settings.teams
    ? "you are on " + G.team.toUpperCase() + ", first team to " + MP.settings.killTarget + " kills wins."
    : "free-for-all, first tank to " + MP.settings.killTarget + " kills wins."));
  if (!activePad) say("Tip: click the battlefield, then press A on your controller to connect it.");
}
function mpGuestOnSnapshot(msg) {
  if (MP.role !== "guest" || (MP.phase !== "match" && MP.phase !== "ended")) return;
  const now = performance.now();
  MP.snapPrev = MP.snapCurr; MP.snapPrevAt = MP.snapCurrAt;
  MP.snapCurr = msg; MP.snapCurrAt = now;
  G.score = Object.assign({ red: 0, blue: 0 }, msg.score || {});
  G.weather = msg.weather || "clear";
  G.radarOutUntil = msg.radarRemain > 0 ? now + msg.radarRemain : 0;
  G.kits = (msg.kits || []).map((k, i) => ({ id: i, x: k[0], y: k[1], at: now - (k[2] || 0) }));
  G.kitRespawns = (msg.kitRespawns || []).map((r) => ({
    x: r[0], y: r[1], at: now + (r[2] || 0), from: now + (r[2] || 0) - KIT_RESPAWN_MS,
  }));
  const prevMineKeys = new Set(G.mines.map((m) => Math.round(m.x) + "," + Math.round(m.y) + "," + m.ownerId));
  G.mines = (msg.mines || []).map((m) => ({
    x: m[0], y: m[1], team: m[2], ownerId: m[3],
    armAt: now + (m[4] || 0), at: now + (m[4] || 0) - MINE_ARM_MS, seed: m[5] || 0,
  }));
  for (const m of G.mines) {
    const key = Math.round(m.x) + "," + Math.round(m.y) + "," + m.ownerId;
    if (!prevMineKeys.has(key) && m.ownerId !== MP.myId && G.player &&
        dist2(m.x, m.y, G.player.x, G.player.y) < 560) sfx.mineArm(m.x, m.y);
  }
  G.smokes = (msg.smokes || []).map((sm) => ({ x: sm[0], y: sm[1], r: sm[2],
    until: now + sm[3], kind: sm[4] || "shell", born: now - (sm[5] || 0) }));
  G.grenades = (msg.grenades || []).map((gr) => ({
    sx: gr[0], sy: gr[1], tx: gr[2], ty: gr[3], t: gr[4], dur: gr[5],
    x: gr[0], y: gr[1], z: 36, team: gr[6], ownerId: gr[7], visualOnly: true,
  }));
  G.supplyDrops = (msg.drops || []).map((d) => ({ x: d[0], y: d[1] }));
  G.artillery = (msg.artillery || []).map((a) => ({ x: a[0], y: a[1], r: a[2], at: now + a[3] }));
  G.shells = (msg.shells || []).map((sh) => ({
    x: sh[0], y: sh[1], vx: sh[2], vy: sh[3], ammo: sh[4], team: sh[5], ownerId: sh[6],
    track: !!sh[7], life: 1,
  }));
  if (Array.isArray(msg.barrelsDead)) {
    msg.barrelsDead.forEach((dead, i) => { if (G.barrels[i]) G.barrels[i].dead = !!dead; });
  }
  G.destroyedObstacles = new Set(msg.destroyedObs || []);
  G.destroyedTrees = new Set(msg.destroyedTrees || []);
  if (Array.isArray(msg.obstacleHp)) G.obstacleHp = msg.obstacleHp;
  if (Array.isArray(msg.treeHp)) G.treeHp = msg.treeHp;
  if (Array.isArray(msg.structuresHp)) {
    msg.structuresHp.forEach((hp, i) => { if (G.structures[i]) G.structures[i].hp = hp; });
  }
  if (msg.local) {
    G.ammo = Object.assign({}, AMMO_MAX, msg.local.ammo || {});
    G.mineCount = msg.local.mineCount != null ? msg.local.mineCount : G.mineCount;
    MP.localCd = {
      smokeCdRemain: msg.local.smokeCdRemain || 0,
      specialCdRemain: msg.local.specialCdRemain || 0,
      trackCdRemain: msg.local.trackCdRemain || 0,
      mineCdRemain: msg.local.mineCdRemain || 0,
      activeMines: msg.local.activeMines || 0,
      at: now,
    };
    if (G.player && msg.local.trackArmed === false && MP.localCd.trackCdRemain > 0)
      G.player.trackArmed = false; /* host consumed the armed track shot */
  }
  // authoritative local state + prediction correction
  const mine = (msg.entities || []).find((e) => e.id === MP.myId);
  if (mine && G.player) {
    const wasDead = G.player.dead;
    G.player.hp = mine.hp; G.player.maxHp = mine.maxHp;
    G.player.dead = !!mine.dead; G.player.respawnIn = mine.respawnIn || 0;
    G.player.reload = mine.reload || 0;
    G.player.protectUntil = now + (mine.protect || 0);
    G.player.kills = mine.kills || 0; G.player.deaths = mine.deaths || 0;
    G.matchKills = mine.kills || 0;
    G.player.name = mine.name; G.player.team = mine.team; G.player.color = mine.color;
    G.player.hidden = !!mine.hidden;
    G.player.trackBroken = !!mine.trackBroken; G.player.trackSide = mine.trackSide || 1;
    G.player.repairing = !!mine.repairing; G.player.repairT = mine.repairT || 0;
    G.player.falling = !!mine.falling; G.player.fallT = mine.fallT || 0;
    G.player.deathCause = mine.deathCause || null;
    G.player.kx = mine.kx || 0; G.player.ky = mine.ky || 0;
    if (mine.healing) {
      if (!G.player.healOver)
        G.player.healOver = { total: 1, done: 0, until: now + 400, tickAt: 0 };
      else G.player.healOver.until = now + 400;
    } else if (G.player.healOver && now > G.player.healOver.until) G.player.healOver = null;
    if (!MP.pred) MP.pred = driveReset({ x: mine.x, y: mine.y, hull: mine.hull, speed: 0 }, mine.x, mine.y, mine.hull);
    if (wasDead && !G.player.dead) MP.localTurret = mine.hull;
    const err = dist2(MP.pred.x, MP.pred.y, mine.x, mine.y);
    if (err > 170 || wasDead !== G.player.dead || G.player.dead) {
      driveReset(MP.pred, mine.x, mine.y, mine.hull);
    } else {
      MP.pred.x += (mine.x - MP.pred.x) * 0.35;
      MP.pred.y += (mine.y - MP.pred.y) * 0.35;
      MP.pred.hull = angleLerp(MP.pred.hull, mine.hull, 0.3);
    }
  }
}
function mpGuestInterpolate(now) {
  const curr = MP.snapCurr;
  if (!curr) return;
  const renderAt = now - 110;
  const prev = MP.snapPrev;
  let alpha = 1;
  if (prev && MP.snapCurrAt > MP.snapPrevAt) {
    alpha = clamp((renderAt - MP.snapPrevAt) / (MP.snapCurrAt - MP.snapPrevAt), 0, 1.35);
  }
  const prevById = new Map();
  if (prev) for (const e of prev.entities || []) prevById.set(e.id, e);
  const seen = new Set();
  const views = [];
  for (const data of curr.entities || []) {
    seen.add(data.id);
    let view = MP.viewMap.get(data.id);
    if (!view) {
      view = mpViewEntityFrom(data, now);
      MP.viewMap.set(data.id, view);
    }
    const p0 = prevById.get(data.id) || data;
    const ex = alpha > 1 ? Math.min(0.15, (renderAt - MP.snapCurrAt) / 1000) : 0;
    view.name = data.name; view.team = data.team; view.color = data.color;
    view.human = !!data.human; view.isAI = !!data.isAI;
    view.hp = data.hp; view.maxHp = data.maxHp; view.dead = !!data.dead;
    view.respawnIn = data.respawnIn || 0; view.reload = data.reload || 0;
    view.protectUntil = now + (data.protect || 0);
    view.kills = data.kills || 0; view.deaths = data.deaths || 0; view.hidden = !!data.hidden;
    view.vx = data.vx || 0; view.vy = data.vy || 0;
    view.trackBroken = !!data.trackBroken; view.trackSide = data.trackSide || 1;
    view.repairing = !!data.repairing; view.repairT = data.repairT || 0;
    view.falling = !!data.falling; view.fallT = data.fallT || 0;
    view.deathCause = data.deathCause || null;
    view.kx = data.kx || 0; view.ky = data.ky || 0;
    if (data.id === MP.myId) {
      // local tank: predicted position, immediate turret
      if (MP.pred) {
        view.x = MP.pred.x; view.y = MP.pred.y; view.hull = MP.pred.hull;
        view.speed = MP.pred.speed; view.turnRate = MP.pred.turnRate;
        view.trackL = MP.pred.trackL; view.trackR = MP.pred.trackR;
        view.treadL = MP.pred.treadL; view.treadR = MP.pred.treadR;
        view.pitch = MP.pred.pitch; view.roll = MP.pred.roll;
        view.throttle = MP.pred.throttle; view.latSlip = MP.pred.latSlip;
        view._spd = Math.abs(MP.pred.speed || 0);
      }
      view.turret = MP.localTurret;
      G.player = view;
    } else {
      view.x = p0.x + (data.x - p0.x) * Math.min(alpha, 1) + (data.vx || 0) * ex;
      view.y = p0.y + (data.y - p0.y) * Math.min(alpha, 1) + (data.vy || 0) * ex;
      view.hull = p0.hull + angleDiff(p0.hull, data.hull) * Math.min(alpha, 1);
      view.turret = p0.turret + angleDiff(p0.turret, data.turret) * Math.min(alpha, 1);
    }
    views.push(view);
  }
  for (const id of [...MP.viewMap.keys()]) {
    if (!seen.has(id) && id !== MP.myId) MP.viewMap.delete(id);
  }
  const obsDt = clamp((now - (MP._interpAt || now)) / 1000, 0.001, 0.1);
  MP._interpAt = now;
  for (const v of views) if (v.id !== MP.myId && !v.dead) driveObserve(v, obsDt);
  MP.viewEntities = views;
  G.bots = views.filter((e) => e.id !== MP.myId);
}

/* ---------- host simulation ---------- */
function mpHostile(a, b) {
  if (!a || !b || a.id === b.id) return false;
  return !MP.settings.teams || a.team !== b.team;
}
function mpEntityById(id) { return MP.entities.find((e) => e.id === id) || null; }
function mpRespawnEntity(e) {
  /* valid spawn farthest from living enemies; clearSpawn keeps it out of the crater */
  let sp = null, bestD = -1;
  const tries = MP.settings.teams ? 6 : 8;
  for (let i = 0; i < tries; i++) {
    const cand = MP.settings.teams
      ? mpSpawnFor(e.team, i % 6, i)
      : mpSpawnFor(e.team, 0, Math.floor(Math.random() * MP_FFA_SPAWNS.length));
    const foes = MP.entities.filter((o) => o.id !== e.id && !o.dead && mpHostile(e, o));
    const d = foes.length ? Math.min(...foes.map((o) => dist2(cand.x, cand.y, o.x, o.y))) : 9999;
    if (d > bestD) { bestD = d; sp = cand; }
  }
  e.x = sp.x; e.y = sp.y;
  e.hull = Math.atan2(800 - sp.y, 1200 - sp.x);
  e.turret = e.hull;
  e.hp = e.maxHp; e.dead = false; e.speed = 0; e.reload = 0.6;
  e.healOver = null;
  tacReset(e);
  driveReset(e, sp.x, sp.y, e.hull);
  e.protectUntil = performance.now() + 3000;
  e.ammo = Object.assign({}, AMMO_MAX); /* AP-X restocked per life */
  e.mineCount = Math.max(e.mineCount, 3);
  if (e.id === "host") { G.chaseAngle = e.hull; MP.localTurret = e.turret; say("Back in the fight! Full HP + mobility, spawn shield up for 3s."); }
}
function mpCheckWin() {
  if (MP.phase !== "match") return;
  if (MP.settings.teams) {
    if (G.score.blue >= MP.settings.killTarget || G.score.red >= MP.settings.killTarget) {
      mpHostEnd({ winnerTeam: G.score.blue >= G.score.red ? "blue" : "red", winnerId: null });
    }
  } else {
    const winner = MP.entities.find((e) => e.kills >= MP.settings.killTarget);
    if (winner) mpHostEnd({ winnerTeam: null, winnerId: winner.id, winnerName: winner.name });
  }
}
function mpHostEnd(info) {
  if (MP.phase === "ended") return;
  MP.phase = "ended";
  const now = performance.now();
  const end = Object.assign({}, info, {
    settings: Object.assign({}, MP.settings),
    score: Object.assign({}, G.score),
    standings: MP.entities.map((e) => mpSerializeEntity(e, now)),
  });
  MP.endInfo = end;
  mpBroadcast({ t: "end", end });
  mpApplyEnd(end);
  mpBroadcastLobby();
}
function mpApplyEnd(end) {
  if (!end || MP.endAwarded && MP.phase === "ended") { /* still refresh standings below */ }
  MP.phase = "ended";
  MP.endInfo = end;
  if (Array.isArray(end.standings)) {
    const now = performance.now();
    MP.viewEntities = end.standings.map((data) => {
      const existing = MP.viewMap.get(data.id) ||
        MP.entities.find((e) => e.id === data.id);
      if (existing && MP.role === "host") return existing;
      const v = mpViewEntityFrom(data, now);
      MP.viewMap.set(v.id, v);
      return v;
    });
    if (MP.role === "host") MP.viewEntities = MP.entities;
  }
  if (end.score) G.score = Object.assign({ red: 0, blue: 0 }, end.score);
  let win = false, title, text;
  if (MP.settings.teams) {
    win = end.winnerTeam === G.team;
    title = win ? "Victory!" : "Defeat";
    text = end.winnerTeam.toUpperCase() + " team reached " + MP.settings.killTarget +
      " kills first (" + Math.max(G.score.red, G.score.blue) + "–" + Math.min(G.score.red, G.score.blue) + ").";
  } else {
    win = end.winnerId === MP.myId;
    const winnerName = end.winnerName ||
      (MP.viewEntities.find((e) => e.id === end.winnerId) || {}).name || "A rival";
    title = win ? "Free-for-all champion!" : winnerName + " wins";
    text = winnerName + " reached " + MP.settings.killTarget + " kills first. You scored " + G.matchKills + ".";
  }
  if (!MP.endAwarded) {
    MP.endAwarded = true;
    if (win) { profile.wins++; saveProfile(); gainXp(120); unlock("victor"); }
    else gainXp(30);
  }
  G.endState = { title, text: text + " · +" + G.xpEarned + " XP this match", win };
  if (!MP.endSoundPlayed) { MP.endSoundPlayed = true; if (win) sfx.victory(); else sfx.defeat(); }
  say(title + " — " + text);
  $("btnRematch").textContent = MP.role === "host" ? "↻ Rematch" : "↻ Request rematch";
  $("btnEndLobby").textContent = "Room lobby";
  $("btnRematch").disabled = false;
  setTimeout(() => { if (G.screen === "battle" && G.endState && MP.active) showEnd(); }, 900);
}
function mpDamageEntity(victim, rawDmg, attackerId, crit, opts) {
  opts = opts || {};
  const now = performance.now();
  if (!victim || victim.dead || MP.phase !== "match") return false;
  const crater = !!opts.crater;
  const instant = !!opts.instant || crater; /* landmine / crater: smashes at once */
  if (!instant && now < victim.protectUntil) return false;
  const dmg = instant ? victim.hp
    : opts.special ? Math.floor(victim.hp / 2) /* AP-X: 50% of CURRENT HP */
    : Math.max(1, Math.min(320, Math.round(rawDmg)));
  if (instant) {
    if (!crater) { victim.tossAt = now; victim.tossDir = Math.random() < 0.5 ? -1 : 1; }
    floatText(victim.x, victim.y - 44, crater ? "☠ CRATER!" : "💣 MINE — INSTANT KO!", "#ff8a5c", 20);
  }
  const wasRepairing = victim.repairing;
  interruptRepair(victim);
  if (wasRepairing && victim.human && victim.id !== "host")
    mpSendToPlayer(victim.id, { t: "ev", kind: "repairInterrupt", evId: ++MP.evSeq });
  if (attackerId) { victim.lastHitBy = attackerId; victim.lastHitAt = now; }
  victim.hp -= dmg;
  victim.shake = Math.min(10, victim.shake + (REDUCED_MOTION ? 1.5 : 5));
  floatText(victim.x, victim.y - 30, opts.special ? "🟣 AP-X -" + dmg :
    "-" + dmg + (crit ? " CRIT!" : ""), opts.special ? "#d9c2ff" : crit ? "#ff8a5c" : "#ffd9a8");
  const attacker = attackerId ? mpEntityById(attackerId) : null;
  if (victim.hp > 0) {
    if (victim.id === "host") {
      sfx.hit(crit); rumbleHit(dmg, crit);
      if (attacker) { G.hitDirAngle = Math.atan2(attacker.y - victim.y, attacker.x - victim.x); G.hitDirUntil = now + 1500; G.hitCrit = !!crit; }
      G.dmgFlashUntil = now + 420;
    }
    else if (victim.human) mpSendToPlayer(victim.id, { t: "ev", kind: "hit", evId: ++MP.evSeq,
      dmg, crit: !!crit, special: !!opts.special,
      fromX: attacker ? Math.round(attacker.x) : null, fromY: attacker ? Math.round(attacker.y) : null });
    if (opts.direct && attacker && attacker.human && attacker.id !== victim.id) {
      if (attacker.id === "host") { G.hitMarkerUntil = now + 350; G.hitMarkerKill = false; }
      else mpSendToPlayer(attacker.id, { t: "ev", kind: "hitmarker", evId: ++MP.evSeq, kill: false,
        text: opts.markerText || null, x: victim.x, y: victim.y - 34,
        color: crit ? "#ff8a5c" : "#fff" });
    }
    return false;
  }
  victim.hp = 0; victim.dead = true; victim.respawnIn = 3; victim.deaths++;
  victim.deathCause = crater ? "crater" : opts.instant ? "mine" : "shell";
  if (!crater) explode(victim.x, victim.y, true, instant ? { kind: "mine" } : undefined);
  pingAt(victim.x, victim.y, instant ? "#ff5040" : "#ffd76a");
  dropKit(victim.x + 40, victim.y + 30);
  if (victim.id === "host") {
    G.deaths++; rumbleKnockout();
    if (crater) say("☠ Into the crater! Respawn in exactly 3.0s at a safe spawn.");
  }
  else if (victim.human) mpSendToPlayer(victim.id, { t: "ev", kind: "ko", evId: ++MP.evSeq,
    mine: !!opts.instant, crater });
  if (attacker && attacker.id !== victim.id) {
    attacker.kills++;
    if (MP.settings.teams && attacker.team !== victim.team) G.score[attacker.team]++;
    if (attacker.id === "host") {
      G.hitMarkerUntil = now + 350; G.hitMarkerKill = true;
      onPlayerKill(victim.name, { mine: !!opts.instant, crater, special: !!opts.special,
        x: victim.x, y: victim.y,
        dist: dist2(attacker.x, attacker.y, victim.x, victim.y) });
      if (opts.instant) unlock("miner");
    } else if (attacker.human) {
      mpSendToPlayer(attacker.id, { t: "ev", kind: "kill", evId: ++MP.evSeq,
        victim: victim.name, mine: !!opts.instant, crater, special: !!opts.special });
    }
  } else if (MP.settings.teams) {
    // environmental knockout: opposing team scores
    G.score[victim.team === "blue" ? "red" : "blue"]++;
  }
  const feedText = crater
    ? "☠ CRATER KILL — " + victim.name + " fell into the pit" +
      (attacker && attacker.id !== victim.id ? " (shoved by " + attacker.name + ")!" : "!")
    : opts.instant
    ? "💣 MINE KILL — " + victim.name + " was smashed" +
      (attacker && attacker.id !== victim.id ? " by " + attacker.name + "'s mine!" : "!")
    : "💥 " + (attacker && attacker.id !== victim.id ? attacker.name + " knocked out " : "") +
      victim.name + (crit ? " with a rear critical!" : attacker ? "!" : " was knocked out!");
  killFeedPush(feedText, crater ? "crater" : opts.instant);
  mpFeed(feedText);
  mpCheckWin();
  return true;
}
function mpAreaDamage(x, y, radius, dmg, attackerId, environmental) {
  const attacker = attackerId ? mpEntityById(attackerId) : null;
  for (const e of MP.entities.slice()) {
    if (e.dead) continue;
    const d = dist2(e.x, e.y, x, y);
    if (d >= radius) continue;
    if (!environmental && attacker && !mpHostile(attacker, e)) continue;
    if (!environmental && !attacker && e.id === attackerId) continue;
    applyKnockback(e, x, y, 260 * (1 - d / radius) + 50, attackerId);
    mpDamageEntity(e, dmg * (1 - d / (radius * 1.6)), attackerId, false);
  }
  for (const st of G.structures) {
    if (st.hp > 0 && dist2(st.x + st.w / 2, st.y + st.h / 2, x, y) < radius + 40) {
      damageStructure(st, dmg * 0.8, attackerId === "host", attacker ? attacker.team : null);
    }
  }
  for (let oi = 0; oi < OBSTACLES.length; oi++) {
    const o = OBSTACLES[oi];
    if (!G.destroyedObstacles.has(oi) &&
        dist2(o.x + o.w / 2, o.y + o.h / 2, x, y) < radius + Math.max(o.w, o.h) / 2) {
      damageObstacle(oi, dmg * 0.7, attackerId === "host", { attackerId });
    }
  }
  for (const b of G.barrels) {
    if (!b.dead && dist2(b.x, b.y, x, y) < radius && (b.x !== x || b.y !== y)) {
      setTimeout(() => mpExplodeBarrel(b, attackerId), 90);
    }
  }
}
function mpExplodeBarrel(barrel, attackerId) {
  if (barrel.dead || MP.phase !== "match") return;
  barrel.dead = true;
  explode(barrel.x, barrel.y, true, { kind: "barrel" });
  mpAreaDamage(barrel.x, barrel.y, 130, 190, attackerId, false);
}
function mpShellImpact(sh, x, y) {
  if (sh.ammo === "smoke") { explode(x, y, false, { kind: "dirt" }); sfx.smokeHiss(x, y); }
  else if (sh.ammo === "he") explode(x, y, true);
  else if (sh.ammo === "special") explode(x, y, true, { kind: "special" });
  else explode(x, y, false, { kind: "dirt" });
  if (sh.ammo === "smoke") {
    G.smokes.push({ x, y, until: performance.now() + 12000, r: 120, kind: "shell" });
    if (sh.ownerId === "host") say("💨 Smoke deployed — enemy vision blocked there.");
  } else if (sh.ammo === "he") {
    mpAreaDamage(x, y, 95, sh.damage * 0.55, sh.ownerId, false);
  }
}
function mpUpdateShells(dt) {
  const now = performance.now();
  for (let si = G.shells.length - 1; si >= 0; si--) {
    const sh = G.shells[si];
    const shooter = mpEntityById(sh.ownerId);
    let dead = false;
    for (let step = 0; step < 3 && !dead; step++) {
      sh.x += (sh.vx * dt) / 3;
      sh.y += (sh.vy * dt) / 3;
      const stHit = G.structures.find((st) => st.hp > 0 &&
        sh.x >= st.x && sh.x <= st.x + st.w && sh.y >= st.y && sh.y <= st.y + st.h);
      if (stHit) {
        if (sh.ammo !== "smoke") {
          const mult = sh.ammo === "he" ? 1.9 : sh.ammo === "special" ? 1.1 : sh.ammo === "ap" ? 0.6 : 0;
          damageStructure(stHit, sh.damage * mult, sh.ownerId === "host", sh.team);
          if (sh.ownerId === "host") { G.hitMarkerUntil = now + 300; G.hitMarkerKill = false; }
        }
        mpShellImpact(sh, sh.x, sh.y); dead = true; break;
      }
      let hitObstacle = false;
      for (let oi = 0; oi < OBSTACLES.length; oi++) {
        if (G.destroyedObstacles.has(oi)) continue;
        const o = OBSTACLES[oi];
        if (!SOLID_KINDS.has(o.kind)) continue;
        if (sh.x >= o.x && sh.x <= o.x + o.w && sh.y >= o.y && sh.y <= o.y + o.h) {
          if (sh.ammo !== "smoke") {
            const mult = sh.ammo === "he" ? 1.9 : sh.ammo === "special" ? 1.1 : sh.ammo === "ap" ? 0.6 : 0;
            const wasDestroyed = G.destroyedObstacles.has(oi);
            damageObstacle(oi, sh.damage * mult * (o.kind === "hedge" || o.kind === "haystack" ? 0.9 : 1), sh.ownerId === "host", { attackerId: sh.ownerId });
            if (!wasDestroyed && G.destroyedObstacles.has(oi) && shooter && shooter.human && shooter.id !== "host") {
              mpSendToPlayer(shooter.id, { t: "ev", kind: "destroyed" });
            }
          }
          mpShellImpact(sh, sh.x, sh.y); dead = true; hitObstacle = true; break;
        }
      }
      if (hitObstacle) break;
      for (let ti = 0; ti < TREES.length; ti++) {
        if (G.destroyedTrees.has(ti)) continue;
        const tr = TREES[ti];
        if (dist2(sh.x, sh.y, tr.x, tr.y) < tr.r * 0.8) {
          if (sh.ammo !== "smoke") damageTree(ti, sh.damage * (sh.ammo === "he" ? 1.6 : sh.ammo === "special" ? 0.9 : 0.8), sh.ownerId === "host");
          mpShellImpact(sh, sh.x, sh.y); dead = true; break;
        }
      }
      if (dead) break;
      const barrel = G.barrels.find((b) => !b.dead && dist2(b.x, b.y, sh.x, sh.y) < 20);
      if (barrel) { mpExplodeBarrel(barrel, sh.ownerId); dead = true; break; }
      const mineIdx = G.mines.findIndex((m) => {
        if (dist2(m.x, m.y, sh.x, sh.y) >= 17) return false;
        if (!MP.settings.teams) return m.ownerId !== sh.ownerId;
        return m.team !== sh.team;
      });
      if (mineIdx >= 0) {
        const m = G.mines[mineIdx];
        G.mines.splice(mineIdx, 1);
        explode(m.x, m.y, false);
        if (sh.ownerId === "host") say("💥 Enemy mine cleared!");
        dead = true; break;
      }
      for (const e of MP.entities) {
        if (e.dead || e.id === sh.ownerId) continue;
        if (shooter && !mpHostile(shooter, e)) continue;
        if (!shooter && MP.settings.teams && e.team === sh.team) continue;
        if (dist2(e.x, e.y, sh.x, sh.y) < 30) {
          if (now < e.protectUntil) { mpShellImpact(sh, sh.x, sh.y); dead = true; break; }
          if (sh.ammo !== "smoke") {
            const dir = dirMult(e.hull, e.x, e.y, sh.fromX, sh.fromY);
            const tz = trackZone(e, sh.x, sh.y);
            let dmg, killed;
            if (sh.ammo === "special") {
              dmg = Math.floor(e.hp / 2);
              applyKnockback(e, sh.fromX, sh.fromY, 240, sh.ownerId);
              killed = mpDamageEntity(e, dmg, sh.ownerId, false, {
                direct: true, special: true, track: sh.track,
                markerText: "🟣 -" + dmg + " AP-X (50% HP)",
              });
            } else {
              dmg = effDamage(sh.damage * (sh.track ? 0.55 : 1) * dir.mult *
                hullDownFactor(e.x, e.y, sh.fromX, sh.fromY), e.def.armor);
              if (sh.ammo === "ap") dmg *= 1.08;
              applyKnockback(e, sh.fromX, sh.fromY, sh.track ? 90 : sh.ammo === "ap" ? 70 : 40, sh.ownerId);
              killed = mpDamageEntity(e, dmg, sh.ownerId, dir.zone === "rear", {
                direct: true, track: sh.track,
                markerText: "-" + Math.round(dmg) + (dir.zone === "rear" ? " REAR CRIT!" : ""),
              });
            }
            if (!killed && e.hp > 0 &&
                ((sh.track && (tz.zone || Math.random() < 0.35)) ||
                 (!sh.track && tz.zone && Math.random() < 0.12))) {
              if (breakTrack(e, tz.side, sh.ownerId === "host")) {
                if (e.human && e.id !== "host")
                  mpSendToPlayer(e.id, { t: "ev", kind: "track", evId: ++MP.evSeq });
                if (shooter && shooter.human && shooter.id !== "host")
                  mpSendToPlayer(shooter.id, { t: "ev", kind: "hitmarker", evId: ++MP.evSeq,
                    kill: false, text: "⛓ TRACK DESTROYED", x: e.x, y: e.y - 46, color: "#ffb45a" });
              }
            }
            if (sh.ownerId === "host") {
              G.hitMarkerUntil = now + 350; G.hitMarkerKill = killed;
              floatText(e.x, e.y - 34, sh.ammo === "special" ? "🟣 -" + dmg + " AP-X (50% HP)" :
                "-" + Math.round(dmg) + (dir.zone === "rear" ? " REAR CRIT!" : ""),
                sh.ammo === "special" ? "#d9c2ff" : dir.zone === "rear" ? "#ff8a5c" : "#fff");
              if (dir.zone === "rear" && sh.ammo !== "special") {
                G.rearCrits++;
                if (G.rearCrits >= 3) unlock("rear-gunner");
              } else if (dir.zone === "front" && sh.ammo !== "special") {
                floatText(e.x, e.y - 52, "front armour", "#c9c9c9");
              }
            }
          }
          mpShellImpact(sh, sh.x, sh.y); dead = true; break;
        }
      }
      if (dead) break;
      if (sh.x < -40 || sh.y < -40 || sh.x > WORLD.w + 40 || sh.y > WORLD.h + 40) { dead = true; break; }
    }
    sh.life -= dt;
    if (dead || sh.life <= 0) {
      if (!dead && sh.life <= 0) mpShellImpact(sh, sh.x, sh.y);
      G.shells.splice(si, 1);
    }
  }
}
function mpAiInput(bot, dt, now) {
  const inp = mpZeroInput();
  inp.ammoType = bot.ammoType || "ap";
  inp.mineSeq = bot.lastMineSeq;
  inp.smokeSeq = bot.lastSmokeSeq || 0;
  inp.repair = !!(bot.trackBroken && now > bot.trackBrokenAt + 1200);
  const detectRange = (G.weather === "sandstorm" ? 520 : G.weather === "fog" ? 620 : G.weather === "rain" ? 900 : G.weather === "dust" ? 820 : 1150)
    + Math.max(0, elevationAt(bot.x, bot.y)) * 9;
  let target = null, targetD = Infinity;
  for (const other of MP.entities) {
    if (other.dead || !mpHostile(bot, other)) continue;
    const d = dist2(bot.x, bot.y, other.x, other.y);
    const range = detectRange * (bot.personality === "sniper" ? 1.25 : 1) * (other.hidden ? 0.4 : 1);
    if (d < targetD && d < range && !inSmoke(other.x, other.y)) {
      targetD = d; target = other;
    }
  }
  // squad orders from a human teammate (teams mode)
  let goal = null;
  if (MP.settings.teams) {
    const leader = MP.entities
      .filter((e) => e.human && !e.dead && e.team === bot.team)
      .sort((a, b) => dist2(bot.x, bot.y, a.x, a.y) - dist2(bot.x, bot.y, b.x, b.y))[0];
    if (leader && leader.squadCmd === "follow") goal = { x: leader.x + (bot.seed > 5 ? 110 : -110), y: leader.y + 70 };
    else if (leader && leader.squadCmd === "defend") {
      const base = spawnPoint(bot.team, 1);
      goal = { x: base.x + (bot.seed > 5 ? 160 : -40), y: base.y + 40 };
    }
  }
  if (!goal) {
    if (bot.hp < bot.maxHp * 0.38 && !(target && targetD < 260) && G.kits.length) {
      const kit = G.kits.slice().sort((a, b) => dist2(bot.x, bot.y, a.x, a.y) - dist2(bot.x, bot.y, b.x, b.y))[0];
      goal = { x: kit.x, y: kit.y };
    } else if (target) goal = { x: target.x, y: target.y };
    else if (MP.settings.teams) {
      const foeBase = spawnPoint(bot.team === "blue" ? "red" : "blue", 1);
      goal = bot.personality === "defensive"
        ? { x: (bot.x + foeBase.x) / 2, y: (bot.y + foeBase.y) / 2 }
        : { x: foeBase.x + Math.cos(bot.seed * 8) * 260, y: foeBase.y + Math.sin(bot.seed * 8) * 200 };
    } else {
      goal = { x: 1200 + Math.cos(bot.seed * 7 + now / 30000) * 620, y: 800 + Math.sin(bot.seed * 5 + now / 30000) * 420 };
    }
  }
  let moveGoal = aiCombatGoal(bot, target, targetD, goal, dt, MP.entities);
  if ((bot.personality === "defensive" || bot.personality === "sniper") &&
      (!target || targetD > 640 || bot.hp < bot.maxHp * 0.55)) {
    const spot = nearestCoverSpot(bot.x, bot.y, 820);
    if (spot && dist2(bot.x, bot.y, moveGoal.x, moveGoal.y) > 60) moveGoal = spot;
  }
  let want = Math.atan2(moveGoal.y - bot.y, moveGoal.x - bot.x);
  const probeBlocked = (ang, dist) => {
    const px = bot.x + Math.cos(ang) * dist, py = bot.y + Math.sin(ang) * dist;
    return pointBlocked(px, py, 20) || craterProbeBlocked(bot, px, py);
  };
  let blocked = probeBlocked(want, 84) || probeBlocked(want, 48);
  for (const m of G.mines) {
    const hostileMine = MP.settings.teams ? m.team !== bot.team : m.ownerId !== bot.id;
    if (hostileMine && now >= (m.armAt || 0) && dist2(bot.x, bot.y, m.x, m.y) < 205) {
      want = Math.atan2(bot.y - m.y, bot.x - m.x) + bot.strafe * 0.85;
      blocked = false;
    }
  }
  if (craterProbeBlocked(bot, bot.x + Math.cos(want) * 84, bot.y + Math.sin(want) * 84)) blocked = true;
  if (blocked) {
    let bestOff = null, bestScore = 1e9;
    for (const off of [0.5, -0.5, 0.95, -0.95, 1.45, -1.45]) {
      if (probeBlocked(want + off, 86)) continue;
      const score = Math.abs(off) + (Math.sign(off) === bot.strafe ? 0 : 0.12);
      if (score < bestScore) { bestScore = score; bestOff = off; }
    }
    want += bestOff != null ? bestOff : bot.strafe * 1.15;
  }
  if (bot.y < CURMAP.guardY) want = Math.PI / 2;
  const diff = angleDiff(bot.hull, want);
  inp.aiDrive = true; /* turn = desired hull rotation, not player steering */
  inp.turn = clamp(diff * 1.9, -1, 1);
  const atGoal = dist2(bot.x, bot.y, moveGoal.x, moveGoal.y) < 46;
  inp.throttle = atGoal ? 0 : clamp(0.2 + Math.cos(diff) * 0.95, 0, 1);
  if (blocked) inp.throttle = Math.min(inp.throttle, 0.42);
  if (bot.trackBroken || bot.repairing) { inp.throttle = 0; inp.turn = 0; }
  else if (bot._escapeT > 0) {
    bot._escapeT -= dt;
    inp.throttle = -0.85;
    inp.turn = bot._escapeDir || 1;
  } else if (moveGoal.reverse && target && !atGoal) {
    /* reverse away gun-first, hull still facing the threat */
    inp.turn = clamp(angleDiff(bot.hull, Math.atan2(target.y - bot.y, target.x - bot.x)) * 1.9, -1, 1);
    inp.throttle = -0.92;
  }
  if (target) {
    const aimErr = Math.sin(now / 620 + bot.seed * 7) * 0.075 * G.DIFF.err *
      (bot.personality === "sniper" ? 0.45 : 1);
    const leadT = targetD / bot.def.shellSpeed * 0.75;
    const tx = target.x + (target.vx || 0) * leadT;
    const ty = target.y + (target.vy || 0) * leadT;
    inp.turret = Math.atan2(ty - bot.y, tx - bot.x) + aimErr;
    const range = (bot.personality === "sniper" ? 720 : 560) + Math.max(0, elevationAt(bot.x, bot.y)) * 7;
    const aligned = Math.abs(angleDiff(bot.turret, Math.atan2(target.y - bot.y, target.x - bot.x))) < 0.09;
    inp.fire = bot.reload <= 0 && targetD < range && aligned &&
      lineOfSight(bot.x, bot.y, target.x, target.y, false) && !inSmoke(bot.x, bot.y);
    inp.ammoType = target.hp > 420 && bot.ammo.special > 0 && now >= bot.specialCdUntil &&
        Math.random() < 0.06 ? "special"
      : bot.hp < bot.maxHp * 0.3 && Math.random() < 0.02 ? "smoke"
      : Math.random() < 0.01 ? "he" : "ap";
    inp.trackArmed = inp.ammoType !== "smoke" && targetD < 540 &&
      now >= bot.trackCdUntil && Math.random() < 0.08;
    if (bot.hp < bot.maxHp * 0.38 && targetD < 540 && now >= bot.smokeCdUntil &&
        Math.random() < dt * 0.6) {
      inp.smokeSeq = (bot.lastSmokeSeq || 0) + 1;
      inp.smokeAim = Math.atan2(target.y - bot.y, target.x - bot.x);
      inp.smokeDist = clamp(targetD / 2, 170, 560);
    }
    bot.mineCooldown -= dt;
    if (bot.mineCooldown <= 0 && targetD < 620 &&
        (bot.personality === "tactical" || bot.personality === "defensive" || bot.personality === "recon")) {
      bot.mineCooldown = 26 + Math.random() * 22;
      inp.mineSeq = bot.lastMineSeq + 1;
    }
  } else {
    inp.turret = bot.hull;
  }
  return inp;
}
function mpStepEntity(e, dt, now) {
  if (e.dead) {
    if (e.falling) { e.fallT -= dt; if (e.fallT <= 0) e.falling = false; }
    if (MP.phase === "match") {
      e.respawnIn -= dt;
      if (e.respawnIn <= 0) mpRespawnEntity(e);
    }
    e.vx = 0; e.vy = 0;
    return;
  }
  let inp = e.input || mpZeroInput();
  if (e.isAI) inp = mpAiInput(e, dt, now);
  else if (e.id !== "host" && now - e.lastInputAt > 1500) inp = mpZeroInput();
  e.ammoType = inp.ammoType || "ap";
  /* track repair: broken tracks take priority over slow HP repair.
     Humans start on the R/X/REPAIR edge; AI starts after a 1.2s delay. */
  if (e.trackBroken && !e.repairing &&
      ((inp.repair && !e._prevRepairInp) ||
       (e.isAI && now > e.trackBrokenAt + 1200))) {
    startTrackRepair(e, e.id === "host");
  }
  e._prevRepairInp = !!inp.repair;
  if (tickTrackRepair(e, dt, now, e.id === "host") && e.human && e.id !== "host")
    mpSendToPlayer(e.id, { t: "ev", kind: "repairDone", evId: ++MP.evSeq });
  const driveIntent = Math.abs(inp.throttle || 0) > 0.18 || Math.abs(inp.turn || 0) > 0.18 ||
    (inp.joyActive && Math.hypot(inp.joyX, inp.joyY) > 0.12);
  if (e.repairing && driveIntent && !e.isAI) interruptRepair(e);
  const repairing = !!inp.repair && !e.trackBroken && e.hp < e.maxHp;
  const immobilized = e.trackBroken || e.repairing;
  const boost = (inp.boost ? 1.35 : 1) * (repairing ? 0.45 : 1) * (G.weather === "rain" ? 0.94 : 1)
    * terrainFactor(e.x, e.y) * slopeFactor(e.x, e.y, e.hull);
  const prevX = e.x, prevY = e.y;
  if (inp.joyActive && Math.hypot(inp.joyX, inp.joyY) > 0.12) {
    const want = (inp.chase || 0) + Math.atan2(inp.joyX, -inp.joyY);
    driveStep(e, e.def, dt, { boost, joyWant: want,
      joyMag: immobilized ? 0 : Math.min(1, Math.hypot(inp.joyX, inp.joyY)) });
  } else {
    driveStep(e, e.def, dt, {
      boost, speedScale: e.isAI ? 0.84 : 1,
      throttle: immobilized ? 0 : clamp(inp.throttle || 0, -1, 1),
      turn: immobilized ? 0 : clamp(inp.turn || 0, -1, 1),
      turnMode: inp.aiDrive ? "hull" : "steer",
    });
  }
  driveCollide(e, dt, prevX, prevY); /* tank-tank separation after all entities step */
  if (e.isAI && !e.trackBroken && !(e._escapeT > 0) && Math.abs(e.throttle || 0) > 0.35 && Math.abs(e.speed) > 34 &&
      Math.hypot(e.x - prevX, e.y - prevY) < Math.abs(e.speed) * dt * 0.22) {
    e._stuckFor = (e._stuckFor || 0) + dt;
    if (e._stuckFor > 0.9) { e._escapeT = 0.85; e._escapeDir = e.strafe || 1; e._stuckFor = 0; }
  } else e._stuckFor = 0;
  updateHidden(e, Math.hypot(e.vx, e.vy), now);
  // turret toward desired angle
  const tDiff = angleDiff(e.turret, inp.turret != null ? inp.turret : e.turret);
  const tStep = e.def.turretSpeed * dt * (e.isAI ? 1 : 1.35);
  e.turret += clamp(tDiff, -tStep, tStep);
  e.reload = Math.max(0, e.reload - dt);
  // repair channel
  if (repairing) {
    e.hp = Math.min(e.maxHp, e.hp + 20 * dt);
    if (now - e.repairFloatAt > 900) {
      e.repairFloatAt = now;
      if (e.id === "host") sfx.repairTick();
      floatText(e.x, e.y - 34, "🔧 repairing…", "#b7dd8f");
    }
  }
  // smoke grenade (edge via sequence; host validates cooldown)
  if ((inp.smokeSeq || 0) > (e.lastSmokeSeq || 0)) {
    e.lastSmokeSeq = inp.smokeSeq;
    if (now >= e.smokeCdUntil && MP.phase === "match") {
      e.smokeCdUntil = now + TAC.smokeCd;
      throwSmokeGrenade(e, inp.smokeAim != null ? inp.smokeAim : e.turret,
        inp.smokeDist || 380, e.team, e.id);
      if (e.id === "host") say("💨 Smoke grenade away — thick cloud for ~7.5s blocks sight, lock and spotting.");
    } else if (e.human && e.id !== "host") {
      mpSendToPlayer(e.id, { t: "ev", kind: "feed", evId: ++MP.evSeq,
        text: "💨 Smoke grenade recharging — " + Math.max(0, (e.smokeCdUntil - now) / 1000).toFixed(1) + "s." });
    }
  }
  // mine deployment (edge via sequence; host validates cooldown + active limit)
  if ((inp.mineSeq || 0) > e.lastMineSeq) {
    e.lastMineSeq = inp.mineSeq;
    if (e.mineCount > 0 && now < e.mineCdUntil) {
      const text = "💣 Mine planter cooling down — " + ((e.mineCdUntil - now) / 1000).toFixed(1) + "s.";
      if (e.id === "host") say(text);
      else if (e.human) mpSendToPlayer(e.id, { t: "ev", kind: "feed", evId: ++MP.evSeq, text });
    } else if (e.mineCount > 0 && activeMinesOf(e.id) >= TAC.mineActive) {
      const text = "💣 Max " + TAC.mineActive + " mines planted at once — one must detonate first.";
      if (e.id === "host") say(text);
      else if (e.human) mpSendToPlayer(e.id, { t: "ev", kind: "feed", evId: ++MP.evSeq, text });
    } else if (e.mineCount > 0) {
      const mSpot = mineDeploySpot(e);
      if (!mineSpotAllowed(mSpot.x, mSpot.y)) {
        if (e.id === "host") say("🚫 Too close to a spawn point — mines can't be planted there.");
        else if (e.human) mpSendToPlayer(e.id, { t: "ev", kind: "feed",
          text: "🚫 Too close to a spawn point — mines can't be planted there." });
      } else if (craterDist(mSpot.x, mSpot.y) < CRATER.killR - 4) {
        if (e.id === "host") say("🚫 That would drop straight into the crater.");
        else if (e.human) mpSendToPlayer(e.id, { t: "ev", kind: "feed", evId: ++MP.evSeq,
          text: "🚫 That would drop straight into the crater." });
      } else {
      e.mineCount--;
      e.mineCdUntil = now + TAC.mineCd;
      deployMine(mSpot.x, mSpot.y, e.team, e.id);
      if (e.id === "host") say("💣 Landmine deployed (" + e.mineCount + " left, " + activeMinesOf(e.id) + "/" + TAC.mineActive + " planted) — arming… it smashes any enemy tank that drives over it and blasts nearby tanks back.");
      else if (G.player && dist2(e.x, e.y, G.player.x, G.player.y) < 560) sfx.mineArm(e.x, e.y);
      }
    } else if (e.id === "host") {
      say("No landmines left — resupply from a drop or repair kit.");
    } else if (e.human) {
      mpSendToPlayer(e.id, { t: "ev", kind: "feed", text: "No landmines left — resupply from a drop or repair kit." });
    }
  }
  // firing
  if (inp.fire && !repairing && e.reload <= 0 && MP.phase === "match") {
    if (e.ammo[e.ammoType] <= 0) {
      const fallback = ["ap", "he", "smoke"].find((a) => e.ammo[a] > 0);
      if (fallback) {
        const text = "Out of " + e.ammoType.toUpperCase() + " shells — switched to " + fallback.toUpperCase() + ". Resupply from drops/kits.";
        e.ammoType = fallback;
        if (e.id === "host") { G.ammoType = fallback; say(text); }
        else if (e.human) mpSendToPlayer(e.id, { t: "ev", kind: "ammo", ammoType: fallback, text });
      } else {
        e.reload = 0.6;
        if (e.isAI) { const sp = e.ammo.special; e.ammo = Object.assign({}, AMMO_MAX); e.ammo.special = sp; }
        else if (e.id === "host") say("Out of ammunition! Find a supply drop or repair kit to resupply.");
        else if (e.human) mpSendToPlayer(e.id, { t: "ev", kind: "feed", text: "Out of ammunition! Find a supply drop or repair kit to resupply." });
      }
    }
    if (e.ammoType === "special" && now < e.specialCdUntil && e.ammo.special > 0) {
      e.reload = 0.35;
      if (e.id === "host" && now > (e._specialMsgAt || 0)) {
        e._specialMsgAt = now + 1600;
        say("🟣 AP-X recharging — " + ((e.specialCdUntil - now) / 1000).toFixed(1) + "s between special shots.");
      }
    } else if (e.ammo[e.ammoType] > 0) {
      const firedAmmo = e.ammoType;
      const firedTrack = !!inp.trackArmed && firedAmmo !== "smoke" && now >= e.trackCdUntil;
      e.ammo[e.ammoType]--;
      e.reload = RELOAD_SECONDS;
      e.protectUntil = 0;
      e.lastFiredAt = now; e.hidden = false;
      if (firedTrack) { e.trackArmed = false; e.trackCdUntil = now + TAC.trackCd; }
      if (firedAmmo === "special") e.specialCdUntil = now + TAC.specialCd;
      const tipX = e.x + Math.cos(e.turret) * (e.def.barrel + 16);
      const tipY = e.y + Math.sin(e.turret) * (e.def.barrel + 16);
      const dmgMult = firedAmmo === "ap" ? 1.12 : firedAmmo === "he" ? 0.85 :
        firedAmmo === "special" ? 1.5 : 0;
      const diffMult = e.isAI ? G.DIFF.dmg : 1;
      const shellSpeed = e.def.shellSpeed * (firedAmmo === "special" ? 1.18 : 1);
      G.shells.push({
        x: tipX, y: tipY,
        vx: Math.cos(e.turret) * shellSpeed, vy: Math.sin(e.turret) * shellSpeed,
        team: e.team, damage: e.def.damage * dmgMult * diffMult,
        owner: e.human ? "player" : "bot", ownerId: e.id, life: 1.8,
        ammo: firedAmmo, track: firedTrack, fromX: e.x, fromY: e.y, z: eyeZ(e.x, e.y),
      });
      e.shake = Math.min(8, e.shake + (REDUCED_MOTION ? 0.8 : 3));
      e.recoilAt = performance.now();
      muzzleFlash(tipX, tipY, e.turret, firedAmmo === "special" ? 1.5 : 1);
      sfx.shoot(e.x, e.y, firedAmmo === "special" ? 230 : e.def.damage, e.id === "host");
      mpBroadcast({ t: "ev", kind: "shot", evId: ++MP.evSeq, x: Math.round(tipX), y: Math.round(tipY),
        angle: e.turret, cal: firedAmmo === "special" ? 230 : e.def.damage, ownerId: e.id });
      if (e.id === "host") rumbleFire();
    }
  }
  // repair station + supply pickup (heal over ~2.2s, generous radius)
  tickHealOver(e, dt, now, e.id === "host");
  for (let i = G.kits.length - 1; i >= 0; i--) {
    const k = G.kits[i];
    if (dist2(e.x, e.y, k.x, k.y) < KIT_PICKUP_R && e.hp < e.maxHp) {
      const total = startHealOver(e);
      G.kits.splice(i, 1);
      scheduleKitRespawn(now);
      e.ammo.ap = Math.min(AMMO_MAX.ap, e.ammo.ap + 10);
      e.ammo.he = Math.min(AMMO_MAX.he, e.ammo.he + 5);
      e.ammo.smoke = Math.min(AMMO_MAX.smoke, e.ammo.smoke + 3);
      e.mineCount = Math.min(5, e.mineCount + 2);
      floatText(e.x, e.y - 40, "✚ REPAIRING", "#8fe063");
      const text = "✚ Repair station: restoring +" + Math.min(total, Math.round(e.maxHp - e.hp)) +
        " HP over ~2s · ammo + mines resupplied";
      if (e.id === "host") { say(text); sfx.heal(); }
      else if (e.human) mpSendToPlayer(e.id, { t: "ev", kind: "heal", text });
    }
  }
  for (let i = G.supplyDrops.length - 1; i >= 0; i--) {
    const d = G.supplyDrops[i];
    if (dist2(e.x, e.y, d.x, d.y) < 52) {
      G.supplyDrops.splice(i, 1);
      { const sp = e.ammo.special; e.ammo = Object.assign({}, AMMO_MAX); e.ammo.special = sp; }
      e.mineCount = 5;
      dropKit(e.x + 70, e.y + 40);
      if (e.id === "host") { say("📦 Supply drop collected — ammo and mines full."); sfx.resupply(); }
      else if (e.human) mpSendToPlayer(e.id, { t: "ev", kind: "heal", text: "📦 Supply drop collected — ammo and mines full, repair kit dropped beside you." });
      else mpFeed("📦 " + e.name + " collected the supply drop.");
    }
  }
}
function mpWorldEvents(dt, now) {
  if (now > MP.weatherUntil) {
    G.weather = rollWeather(G.weather);
    MP.weatherUntil = now + 60000 + Math.random() * 40000;
    mpBanner(weatherBanner(G.weather));
  }
  if (now > MP.eventAt) {
    MP.eventAt = now + 50000 + Math.random() * 30000;
    const roll = Math.random();
    if (roll < 0.34) {
      const anchor = MP.entities[Math.floor(Math.random() * MP.entities.length)];
      for (let i = 0; i < 5; i++) {
        G.artillery.push({
          x: clamp((anchor ? anchor.x : 1200) + (Math.random() - 0.5) * 900, 80, WORLD.w - 80),
          y: clamp((anchor ? anchor.y : 820) + (Math.random() - 0.5) * 700, CURMAP.artyMinY, WORLD.h - 80),
          at: now + 2600 + i * 650, r: 105,
        });
      }
      mpBanner("💣 Artillery barrage incoming — red rings mark impact zones. Move!");
    } else if (roll < 0.62) {
      G.supplyDrops.push({ x: 300 + Math.random() * (WORLD.w - 600), y: CURMAP.supplyMinY + Math.random() * (WORLD.h - CURMAP.supplyMinY - 140) });
      mpBanner("📦 Emergency supply drop on the battlefield — drive over it for full ammo and mines (marked on minimap).");
    } else if (roll < 0.82) {
      G.radarOutUntil = now + 25000;
      mpBanner("📡 Radar jammed for 25s — minimap spotting is down!");
    } else {
      G.weather = CURMAP.id === "desert" ? "sandstorm" : "fog"; MP.weatherUntil = now + 22000;
      mpBanner(CURMAP.id === "desert"
        ? "🏜 A wall of sand rolls over the battlefield — SANDSTORM!"
        : "🌫 A fog bank rolls off the Channel…");
    }
  }
  for (let i = G.artillery.length - 1; i >= 0; i--) {
    const a = G.artillery[i];
    if (!a.wh && a.at - now < 900 && a.at > now) { a.wh = true; sfx.artilleryWhistle(a.x, a.y); }
    if (now >= a.at) {
      G.artillery.splice(i, 1);
      explode(a.x, a.y, true);
      mpAreaDamage(a.x, a.y, a.r, 150, null, true);
    }
  }
  // landmines trigger (hostile only)
  for (let i = G.mines.length - 1; i >= 0; i--) {
    const m = G.mines[i];
    if (now < (m.armAt || m.at + MINE_ARM_MS)) continue;
    const owner = m.ownerId ? mpEntityById(m.ownerId) : null;
    let triggered = false, mineVictim = null;
    for (const e of MP.entities) {
      if (e.dead || e.id === m.ownerId) continue;
      if (MP.settings.teams && e.team === m.team) continue;
      if (dist2(e.x, e.y, m.x, m.y) < 40) {
        const killed = mpDamageEntity(e, e.hp, m.ownerId, false, { instant: true });
        if (killed && m.ownerId === "host") unlock("miner");
        if (e.id === "host") say("💣 You drove over a landmine — smashed instantly!");
        else if (e.human) mpSendToPlayer(e.id, { t: "ev", kind: "feed",
          text: "💣 You drove over a landmine — smashed instantly!" });
        triggered = true; mineVictim = e;
        break;
      }
    }
    if (triggered) {
      G.mines.splice(i, 1);
      for (const e of MP.entities) { /* blast shoves nearby tanks (crater!) */
        if (e === mineVictim || e.dead) continue;
        const d = dist2(e.x, e.y, m.x, m.y);
        if (d < 155) applyKnockback(e, m.x, m.y, 310 * (1 - d / 155) + 60, m.ownerId);
      }
      explode(m.x, m.y, true, { kind: "mine" });
      for (let j = 0; j < 16; j++) {
        const a = Math.random() * Math.PI * 2, sp = 30 + Math.random() * 90;
        spawnP({ x: m.x, y: m.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, z: 4,
          vz: 150 + Math.random() * 190, life: 0, maxLife: 0.8 + Math.random() * 0.7,
          size: 4 + Math.random() * 6, kind: "debris",
          color: CURMAP.id === "desert" ? "#c9a05e" : "#6b5636" });
      }
    }
    void owner;
  }
  processKitRespawns(now);
  updateGrenades(dt, now);
  G.smokes = G.smokes.filter((sm) => sm.until > now);
}
function mpCraterCheck(now) {
  if (MP.phase !== "match") return;
  for (const e of MP.entities.slice()) {
    if (e.dead || e.hp <= 0 || e.falling) continue;
    if (!inCraterKill(e.x, e.y)) continue;
    const creditId = craterCredit(e, now);
    e.falling = true; e.fallT = 0.85;
    sfx.craterFall(e.x, e.y);
    explode(e.x, e.y, false, { kind: "dirt" });
    mpDamageEntity(e, e.hp, creditId, false, { crater: true });
    e.respawnIn = TAC.respawnSecs;
  }
}
function mpHostStep(dt, now) {
  if (MP.phase === "match") {
    mpWorldEvents(dt, now);
    for (const e of MP.entities.slice()) mpStepEntity(e, dt, now);
    separateTanks(MP.entities);
    mpUpdateShells(dt);
    mpCraterCheck(now);
  } else if (MP.phase === "ended") {
    mpUpdateShells(dt);
  }
  const me = mpEntityById("host");
  if (me) {
    G.player = me;
    G.bots = MP.entities.filter((e) => e.id !== "host");
    MP.viewEntities = MP.entities;
    G.ammo = me.ammo;
    G.mineCount = me.mineCount;
    G.matchKills = me.kills;
    G.deaths = me.deaths;
  }
}
function mpBroadcastSnapshot(now) {
  if (MP.role !== "host" || !MP.conns.size) return;
  const r2 = (v) => Math.round(v * 10) / 10;
  const base = {
    t: "snap", tick: ++MP.tick,
    entities: MP.entities.map((e) => mpSerializeEntity(e, now)),
    shells: G.shells.map((sh) => [r2(sh.x), r2(sh.y), Math.round(sh.vx), Math.round(sh.vy), sh.ammo, sh.team, sh.ownerId, sh.track ? 1 : 0]),
    grenades: G.grenades.map((gr) => [r2(gr.sx), r2(gr.sy), r2(gr.tx), r2(gr.ty),
      Math.round(gr.t * 100) / 100, gr.dur, gr.team, gr.ownerId]),
    kits: G.kits.map((k) => [Math.round(k.x), Math.round(k.y), Math.max(0, Math.round(now - (k.at || now)))]),
    kitRespawns: (G.kitRespawns || []).map((r) => [Math.round(r.x), Math.round(r.y), Math.max(0, Math.round(r.at - now))]),
    mines: G.mines.map((m) => [Math.round(m.x), Math.round(m.y), m.team, m.ownerId,
      Math.max(0, Math.round((m.armAt || now) - now)), Math.round((m.seed || 0) * 100) / 100]),
    smokes: G.smokes.map((sm) => [Math.round(sm.x), Math.round(sm.y), sm.r,
      Math.max(0, Math.round(sm.until - now)), sm.kind || "shell",
      Math.max(0, Math.round(now - (sm.born || now)))]),
    drops: G.supplyDrops.map((d) => [Math.round(d.x), Math.round(d.y)]),
    artillery: G.artillery.map((a) => [Math.round(a.x), Math.round(a.y), a.r, Math.max(0, Math.round(a.at - now))]),
    barrelsDead: G.barrels.map((b) => !!b.dead),
    destroyedObs: [...G.destroyedObstacles],
    destroyedTrees: [...G.destroyedTrees],
    obstacleHp: G.obstacleHp.map((v) => Math.round(v)),
    treeHp: G.treeHp.map((v) => Math.round(v)),
    structuresHp: G.structures.map((st) => Math.round(st.hp)),
    weather: G.weather,
    radarRemain: Math.max(0, Math.round(G.radarOutUntil - now)),
    score: Object.assign({}, G.score),
  };
  for (const [playerId, conn] of MP.conns) {
    const ent = mpEntityById(playerId);
    const msg = Object.assign({}, base, {
      local: ent ? { ammo: Object.assign({}, ent.ammo), mineCount: ent.mineCount,
        smokeCdRemain: Math.max(0, Math.round(ent.smokeCdUntil - now)),
        specialCdRemain: Math.max(0, Math.round(ent.specialCdUntil - now)),
        trackCdRemain: Math.max(0, Math.round(ent.trackCdUntil - now)),
        mineCdRemain: Math.max(0, Math.round(ent.mineCdUntil - now)),
        activeMines: activeMinesOf(ent.id),
        trackArmed: !!ent.trackArmed } : null,
    });
    mpSend(conn, msg);
  }
}

/* ---------- local input (identical for host + guests) ---------- */
function mpRequestSmoke() {
  if (!G.player || G.player.dead || G.endState) return;
  const tac = localTactical(performance.now());
  if (tac.smokeCd > 0) {
    say("💨 Smoke grenade recharging — " + (tac.smokeCd / 1000).toFixed(1) + "s."); return;
  }
  MP.smokeSeq++;
  say("💨 Smoke grenade away — thick cloud for ~7.5s blocks sight, lock and spotting.");
  if (MP.role === "guest" && MP.hostConn) {
    mpSend(MP.hostConn, { t: "input", input: Object.assign({}, MP.localInput || mpZeroInput(),
      { smokeSeq: MP.smokeSeq, smokeAim: MP.localTurret, smokeDist: G.aimDist }) });
  }
}
function mpRequestRepair() {
  const p = G.player;
  if (!p || p.dead || G.endState) return;
  if (!p.trackBroken) return;
  MP.repairPulseUntil = performance.now() + 600;
  if (MP.role === "host") {
    const me = mpEntityById("host");
    if (me) startTrackRepair(me, true);
  } else if (MP.hostConn) {
    mpSend(MP.hostConn, { t: "input", input: Object.assign({}, MP.localInput || mpZeroInput(),
      { repair: true }) });
    say("🔧 Repairing tracks… stay still for 3.0s (driving or taking a hit interrupts).");
  }
}
function mpRequestMine() {
  if (!G.player || G.player.dead || G.endState) return;
  if (G.mineCount <= 0) { say("No landmines left — resupply from a drop or repair kit."); return; }
  sfx.mineDeploy();
  MP.mineSeq++;
  if (MP.role === "guest" && MP.hostConn) {
    // send immediately so the mine lands without waiting for the next input tick
    mpSend(MP.hostConn, { t: "input", input: Object.assign({}, MP.localInput || mpZeroInput(), { mineSeq: MP.mineSeq }) });
  }
}
function mpComputeLocalInput(dt, now, inp) {
  const p = G.player;
  const out = mpZeroInput();
  out.ammoType = G.ammoType;
  out.mineSeq = MP.mineSeq;
  out.smokeSeq = MP.smokeSeq;
  out.smokeAim = MP.localTurret;
  out.smokeDist = G.aimDist;
  out.trackArmed = !!(p && p.trackArmed);
  out.squad = G.squadCmd;
  out.chase = G.chaseAngle;
  out.turret = MP.localTurret;
  if (!p || p.dead || G.paused || G.endState) {
    MP.localInput = out;
    return out;
  }
  const padDriveX = inp ? inp.driveX : 0, padDriveY = inp ? inp.driveY : 0;
  const padAimX = inp ? inp.aimX : 0, padAimY = inp ? inp.aimY : 0;
  out.throttle = clamp(((keys.has("KeyW") ? 1 : 0) - (keys.has("KeyS") ? 1 : 0)) - padDriveY, -1, 1);
  out.turn = clamp(((keys.has("KeyD") ? 1 : 0) - (keys.has("KeyA") ? 1 : 0)) + padDriveX, -1, 1);
  out.boost = keys.has("ShiftLeft") || keys.has("ShiftRight") || (inp ? inp.boost : false);
  if (joy.active && Math.hypot(joy.x, joy.y) > 0.12) {
    out.joyActive = true; out.joyX = joy.x; out.joyY = joy.y;
  }
  out.fire = mouse.down || keys.has("Space") || touchFire || (inp ? inp.fire : false);
  out.repair = keys.has("KeyR") || padRepairHeld || now < MP.repairPulseUntil;
  /* turret aim with the same strong assist as solo */
  const tank = G.tank;
  const settleRange = (dist) => {
    if (now < G.rangeOverrideUntil) return;
    const want = clamp(dist, 170, 820);
    G.aimDist += (want - G.aimDist) * Math.min(1, dt * 5.5);
  };
  let aimAngle = null;
  const arrowTurn = (keys.has("ArrowRight") ? 1 : 0) - (keys.has("ArrowLeft") ? 1 : 0);
  if (keys.has("ArrowUp")) { G.aimDist = Math.min(820, G.aimDist + 340 * dt); G.rangeOverrideUntil = now + 1200; }
  if (keys.has("ArrowDown")) { G.aimDist = Math.max(170, G.aimDist - 340 * dt); G.rangeOverrideUntil = now + 1200; }
  if (arrowTurn || keys.has("KeyQ") || keys.has("KeyE")) {
    manualAim = true;
    const turn = arrowTurn || (keys.has("KeyE") ? 1 : -1);
    MP.localTurret += turn * tank.turretSpeed * dt;
    const assist = findAssist(MP.localTurret, 0.27, now);
    if (assist) {
      const toward = Math.sign(assist.diff) === turn;
      MP.localTurret += assist.diff * Math.min(1, dt * (toward ? 11 : 3));
      settleRange(assist.dist);
    }
  } else if (padAimX !== 0 || padAimY !== 0) {
    manualAim = true;
    if (padAimY !== 0) {
      G.aimDist = clamp(G.aimDist - padAimY * 340 * dt, 170, 820);
      G.rangeOverrideUntil = now + 1200;
    }
    if (padAimX !== 0) {
      MP.localTurret += padAimX * tank.turretSpeed * 1.55 * dt;
      const assist = findAssist(MP.localTurret, 0.27, now);
      if (assist) {
        const toward = Math.sign(assist.diff) === Math.sign(padAimX);
        MP.localTurret += assist.diff * Math.min(1, dt * (toward ? 11 : 3));
        settleRange(assist.dist);
      }
    }
  } else if (mouse.seen && !joy.active && !manualAim) {
    aimAngle = Math.atan2(mouse.y - p.y, mouse.x - p.x);
  } else if (touchAim.active) {
    aimAngle = Math.atan2(touchAim.y - p.y, touchAim.x - p.x);
  } else {
    const assist = findAssist(MP.localTurret, out.fire ? 0.52 : 0.42, now);
    if (assist && (out.fire || assist.id === G.lockId)) {
      MP.localTurret += assist.diff * Math.min(1, dt * (out.fire ? 7 : 5));
      settleRange(assist.dist);
    }
  }
  if (aimAngle !== null) {
    const assist = findAssist(aimAngle, 0.31, now);
    if (assist) {
      aimAngle = Math.atan2(assist.y - p.y, assist.x - p.x);
      settleRange(assist.dist);
    }
    MP.localTurret = angleLerp(MP.localTurret, aimAngle, Math.min(1, dt * 14));
  }
  const lock = findAssist(MP.localTurret, 0.24, now);
  G.lockTarget = lock;
  G.lockId = lock ? lock.id : null;
  out.turret = MP.localTurret;
  MP.localInput = out;
  return out;
}
function mpGuestPredict(dt, input) {
  const p = G.player;
  if (!p || !MP.pred || p.dead || G.paused || G.endState) return;
  const tank = G.tank;
  const repairing = input.repair && !p.trackBroken && p.hp < p.maxHp;
  const immobilized = p.trackBroken || p.repairing;
  MP.pred.kx = p.kx || 0; MP.pred.ky = p.ky || 0;
  const boost = (input.boost ? 1.35 : 1) * (repairing ? 0.45 : 1) * (G.weather === "rain" ? 0.94 : 1)
    * terrainFactor(MP.pred.x, MP.pred.y) * slopeFactor(MP.pred.x, MP.pred.y, MP.pred.hull);
  const prevX = MP.pred.x, prevY = MP.pred.y;
  if (input.joyActive && Math.hypot(input.joyX, input.joyY) > 0.12) {
    const want = G.chaseAngle + Math.atan2(input.joyX, -input.joyY);
    driveStep(MP.pred, tank, dt, { boost, joyWant: want,
      joyMag: immobilized ? 0 : Math.min(1, Math.hypot(input.joyX, input.joyY)) });
  } else {
    driveStep(MP.pred, tank, dt, { boost,
      throttle: immobilized ? 0 : input.throttle, turn: immobilized ? 0 : input.turn });
  }
  driveCollide(MP.pred, dt, prevX, prevY);
  /* guest prediction: slide against the tanks we can see (host confirms) */
  for (const other of G.bots) {
    if (!tankAlive(other)) continue;
    const dx = MP.pred.x - other.x, dy = MP.pred.y - other.y, d = Math.hypot(dx, dy);
    if (d > 0.01 && d < 50) { MP.pred.x = other.x + (dx / d) * 50; MP.pred.y = other.y + (dy / d) * 50; }
  }
  collideCircle(MP.pred, TANK_COLLIDE_R);
  p.speed = MP.pred.speed;
}
function mpFrame(dt, now, inp) {
  const input = mpComputeLocalInput(dt, now, inp);
  if (MP.role === "host") {
    const me = mpEntityById("host");
    if (me) {
      me.input = input;
      me.lastInputAt = now;
      me.squadCmd = input.squad;
    }
    // fixed-ish substeps so a slow frame cannot tunnel shells
    let remaining = dt;
    while (remaining > 0) {
      const step = Math.min(remaining, 1 / 30);
      mpHostStep(step, now);
      remaining -= step;
    }
    if (now - MP.lastSnapSent >= 55) {
      MP.lastSnapSent = now;
      mpBroadcastSnapshot(now);
    }
  } else if (MP.role === "guest") {
    mpGuestPredict(dt, input);
    // local fire feedback (host confirms the shell in the next snapshot)
    if (input.fire && !MP.prevFire && G.player && !G.player.dead &&
        G.player.reload <= 0 && G.ammo[G.ammoType] > 0) {
      rumbleFire();
      G.player.recoilAt = now;
      muzzleFlash(G.player.x + Math.cos(G.player.turret) * (G.tank.barrel + 16),
        G.player.y + Math.sin(G.player.turret) * (G.tank.barrel + 16), G.player.turret, 1);
      sfx.shoot(G.player.x, G.player.y, G.tank.damage, true);
    }
    MP.prevFire = !!input.fire;
    if (MP.hostConn && now - MP.lastInputSent >= 50) {
      MP.lastInputSent = now;
      mpSend(MP.hostConn, { t: "input", input });
    }
    mpGuestInterpolate(now);
    // shells + grenades extrapolate between snapshots (visual only)
    for (const sh of G.shells) { sh.x += sh.vx * dt; sh.y += sh.vy * dt; }
    updateGrenades(dt, now);
    if (G.player && G.player.falling) {
      G.player.fallT -= dt;
      if (G.player.fallT <= 0) G.player.falling = false;
    }
  }
  if (MP.role === "guest" && G.player && G.player.healOver)
    tickHealOver(G.player, dt, now, true, true);
  updateTrackFx(dt);
}

/* ---------- rematch / back to room lobby ---------- */
function mpRematch() {
  if (!MP.active) return;
  if (MP.role === "host") {
    $("endOverlay").classList.remove("on");
    mpHostStartMatch(true);
  } else if (MP.hostConn) {
    mpSend(MP.hostConn, { t: "rematchReq" });
    $("btnRematch").textContent = "↻ Waiting for host…";
    $("btnRematch").disabled = true;
    $("endNote").textContent = "Rematch requested — the host can start it for everyone.";
  }
}
function mpEndLobby() {
  if (!MP.active) return;
  if (MP.role === "host") mpHostToLobby();
  else if (MP.hostConn) {
    mpSend(MP.hostConn, { t: "toLobbyReq" });
    $("endNote").textContent = "Asked the host to return everyone to the room lobby…";
  }
}
function mpHostToLobby() {
  if (MP.role !== "host") return;
  MP.phase = "lobby";
  for (const pl of MP.players) pl.ready = !!pl.host;
  mpBroadcast({ t: "toLobby" });
  mpReturnToRoomLobby();
  mpBroadcastLobby();
}
function mpReturnToRoomLobby() {
  MP.phase = "lobby";
  MP.entities = []; MP.viewEntities = []; MP.viewMap = new Map();
  MP.snapPrev = null; MP.snapCurr = null; MP.pred = null;
  G.screen = "lobby"; G.paused = false; G.endState = null;
  $("battle").classList.remove("on");
  $("endOverlay").classList.remove("on");
  $("pauseOverlay").classList.remove("on");
  $("scoresOverlay").classList.remove("on");
  $("lobby").classList.remove("hidden");
  $("padPanelSlotLobby").appendChild($("padPanel"));
  $("endNote").textContent = "";
  $("btnRematch").textContent = "↻ Rematch";
  $("btnRematch").disabled = false;
  profile = loadProfile();
  renderLobby();
  mpSetStatus("Back in room " + MP.code + " — " + (MP.role === "host"
    ? "adjust settings or start the next match."
    : "waiting for the host to start the next match."), "good");
  menuNav.idx = -1;
  showScreen("mp");
}

/* ---------- room controls wiring ---------- */
function mpHostSettingsChanged() {
  if (MP.role !== "host") return;
  mpBroadcastLobby();
}
$("mpCreate").addEventListener("click", () => { sfx.join(); mpCreateRoom(); });
$("mpJoin").addEventListener("click", () => { sfx.join(); mpJoinRoom(); });
$("mpShowJoin").addEventListener("click", () => {
  MP.view = "join";
  if (!$("mpJoinCode").value && MP.lastCode) $("mpJoinCode").value = MP.lastCode;
  mpRenderRoom();
  menuNav.idx = -1;
  try { $("mpJoinCode").focus(); } catch (e) { /* ignore */ }
});
$("mpBackChoice").addEventListener("click", () => { MP.view = "choice"; mpRenderRoom(); menuNav.idx = -1; });
$("mpRetry").addEventListener("click", () => {
  if (MP.lastAction === "create") mpCreateRoom();
  else if (MP.lastAction === "join") mpJoinRoom();
});
$("mpJoinCode").addEventListener("input", (e) => {
  const clean = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  if (e.target.value !== clean) e.target.value = clean;
});
$("mpJoinCode").addEventListener("paste", () => {
  setTimeout(() => {
    const el = $("mpJoinCode");
    const m = el.value.toUpperCase().match(/ROOM=([A-Z0-9]{4,6})/);
    el.value = (m ? m[1] : el.value).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  }, 0);
});
$("mpJoinCode").addEventListener("keydown", (e) => {
  if (e.key === "Enter") mpJoinRoom();
});
$("mpCopy").addEventListener("click", () =>
  mpCopyText(MP.code, "Room code " + MP.code + " copied — send it to your friends."));
$("mpCopyInvite").addEventListener("click", () =>
  mpCopyText(mpInviteText(), "Invite copied — friends open the game, tap Multiplayer → Join room, and enter code " + MP.code + "."));
$("mpShare").addEventListener("click", async () => {
  try {
    await navigator.share({ title: "Normandy Tank Battle", text: mpInviteText() });
  } catch (e) { /* user cancelled share sheet */ }
});
$("mpSettingsToggle").addEventListener("click", () => {
  const wrap = $("mpSettingsWrap");
  const open = wrap.classList.contains("hidden");
  wrap.classList.toggle("hidden", !open);
  $("mpSettingsToggle").setAttribute("aria-expanded", String(open));
  $("mpSettingsToggle").textContent = open ? "⚙ Room settings ▾" : "⚙ Room settings ▸";
  menuNav.idx = -1;
});
$("mpLeave").addEventListener("click", () => {
  sfx.leave();
  mpLeaveRoom();
});
$("mpReady").addEventListener("click", () => {
  const me = mpLocalPlayer();
  if (!me) return;
  me.ready = !me.ready;
  if (me.ready) sfx.readyUp();
  if (MP.role === "host") mpBroadcastLobby();
  else {
    mpSend(MP.hostConn, { t: "update", name: mpMyName(), tankId: settings.tankId, team: settings.team, ready: me.ready });
    mpRenderRoom();
  }
});
$("mpStart").addEventListener("click", () => mpHostStartMatch(false));
document.querySelectorAll("#mpTeamsSeg button").forEach((b) => {
  b.addEventListener("click", () => {
    if (MP.role !== "host") return;
    MP.settings.teams = b.dataset.mpteams === "teams";
    MP.settings.killTarget = MP.settings.teams ? 30 : 15;
    mpHostSettingsChanged();
  });
});
document.querySelectorAll("#mpTeamSeg button").forEach((b) => {
  b.addEventListener("click", () => {
    settings.team = b.dataset.mpteam;
    renderLobby();
    mpSyncLocalProfile();
  });
});
document.querySelectorAll("#mpAiDiffSeg button").forEach((b) => {
  b.addEventListener("click", () => {
    if (MP.role !== "host") return;
    MP.settings.aiDiff = b.dataset.mpdiff;
    mpHostSettingsChanged();
  });
});
$("mpAiFill").addEventListener("click", () => {
  if (MP.role !== "host") return;
  MP.settings.aiFill = !MP.settings.aiFill;
  mpHostSettingsChanged();
});
$("mpAutoBalance").addEventListener("click", () => {
  if (MP.role !== "host") return;
  MP.settings.autoBalance = !MP.settings.autoBalance;
  mpHostSettingsChanged();
});
$("mpAiCount").addEventListener("change", (e) => {
  if (MP.role !== "host") return;
  MP.settings.aiCount = clamp(parseInt(e.target.value, 10) || 0, 0, 8);
  mpHostSettingsChanged();
});
$("mpKillTarget").addEventListener("change", (e) => {
  if (MP.role !== "host") return;
  MP.settings.killTarget = clamp(parseInt(e.target.value, 10) || (MP.settings.teams ? 30 : 15), 1, 99);
  mpHostSettingsChanged();
});
