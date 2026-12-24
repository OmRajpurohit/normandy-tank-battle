/* ===== FILE: assets/js/08-input-screens-boot.js ===== */
/* ---------- input wiring ---------- */
function toWorld(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const sx = (clientX - rect.left - G.size.w / 2) / G.cam.focal;
  const sy = (G.size.h / 2 - (clientY - rect.top)) / G.cam.focal;
  const f = { x: Math.cos(G.cam.angle), y: Math.sin(G.cam.angle) };
  const r = { x: -f.y, y: f.x };
  const cp = Math.cos(G.cam.pitch), sp = Math.sin(G.cam.pitch);
  const ground = { x: r.x * sx + f.x * (sy * sp + cp), y: r.y * sx + f.y * (sy * sp + cp) };
  const dz = sy * cp - sp;
  if (dz >= -0.02 || !G.player) {
    return G.player
      ? { x: G.player.x + f.x * 600, y: G.player.y + f.y * 600 }
      : { x: 1200, y: 820 };
  }
  const t = G.cam.z / -dz;
  return { x: G.cam.x + ground.x * t, y: G.cam.y + ground.y * t };
}
canvas.addEventListener("pointermove", (e) => {
  const w = toWorld(e.clientX, e.clientY);
  if (e.pointerType === "mouse") { mouse.x = w.x; mouse.y = w.y; mouse.seen = true; manualAim = false; }
  else if (touchAim.active) { touchAim.x = w.x; touchAim.y = w.y; }
});
canvas.addEventListener("pointerdown", (e) => {
  try { window.focus(); } catch (err) { /* ignore */ }
  const w = toWorld(e.clientX, e.clientY);
  if (e.pointerType === "mouse") { mouse.x = w.x; mouse.y = w.y; mouse.seen = true; mouse.down = true; manualAim = false; }
  else { touchAim.x = w.x; touchAim.y = w.y; touchAim.active = true; }
});
window.addEventListener("pointerup", (e) => {
  if (e.pointerType === "mouse") mouse.down = false;
  else touchAim.active = false;
});
window.addEventListener("pointerdown", () => { try { window.focus(); } catch (e) { /* ignore */ } audioUnlock(); });
window.addEventListener("keydown", () => audioUnlock());
document.addEventListener("click", (e) => {
  if (e.target.closest("button")) sfx.uiClick();
});
document.addEventListener("mouseover", (e) => {
  if (e.target.closest && e.target.closest("button:not(:disabled)")) sfx.uiHover();
});
window.addEventListener("blur", () => { keys.clear(); mouse.down = false; touchFire = false; });

window.addEventListener("keydown", (e) => {
  const k = e.code;
  if (["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Space"].includes(k) && G.screen === "battle") e.preventDefault();
  if (e.repeat) { keys.add(k); return; }
  keys.add(k);
  const typing = e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT");
  if (k === "KeyM" && !typing) {
    settings.sound = !settings.sound; saveSettings(); syncToggles(); applyVolumes();
    if (G.screen === "battle") say(settings.sound ? "🔊 Sound on" : "🔇 Sound muted (M)");
    return;
  }
  if (G.screen !== "battle") return;
  if (k === "Digit1" || k === "Digit2" || k === "Digit3" || k === "Digit4") {
    selectAmmo(k === "Digit1" ? "ap" : k === "Digit2" ? "he" : k === "Digit3" ? "smoke" : "special");
  }
  if (k === "KeyF") tryDeployMine();
  if (k === "KeyG") tryThrowSmoke();
  if (k === "KeyT") tryToggleTrack();
  if (k === "KeyR") tryStartRepair();
  if (k === "KeyZ") { G.squadCmd = "follow"; sfx.squad(); say("Squad: FOLLOW me."); }
  if (k === "KeyX") { G.squadCmd = "defend"; sfx.squad(); say("Squad: DEFEND position."); }
  if (k === "KeyC") { G.squadCmd = "attack"; sfx.squad(); say("Squad: ATTACK!"); }
  if (k === "KeyV" && G.mode === "convoy") {
    G.convoyRoute = G.convoyRoute === 0 ? 1 : 0;
    for (const tr of G.trucks) tr.wp = Math.min(tr.wp, CONVOY_ROUTES[G.convoyRoute].length - 1);
    say("Convoy route: " + (CURMAP.id === "desert"
      ? (G.convoyRoute === 0 ? "village road" : "oasis road")
      : (G.convoyRoute === 0 ? "village road" : "southern road")) + ".");
  }
  if (k === "Tab") { e.preventDefault(); if (!G.endState) toggleScores(); }
  if (k === "Escape" || k === "KeyP") {
    if ($("scoresOverlay").classList.contains("on")) toggleScores(false);
    else setPaused(!G.paused);
  }
  if (k === "Enter" && G.endState && $("endOverlay").classList.contains("on")) {
    if (MP.active) mpRematch(); else startBattle();
  }
});
window.addEventListener("keyup", (e) => {
  keys.delete(e.code);
  if (e.code === "Space" && G.screen === "battle") e.preventDefault();
});

/* touch joystick + buttons */
(function wireTouch() {
  const base = $("joyBase"), nub = $("joyNub");
  let joyId = null;
  const setJoy = (e) => {
    const rect = base.getBoundingClientRect();
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    let dx = (e.clientX - cx) / (rect.width / 2);
    let dy = (e.clientY - cy) / (rect.height / 2);
    const mag = Math.hypot(dx, dy);
    if (mag > 1) { dx /= mag; dy /= mag; }
    joy.x = dx; joy.y = dy; joy.active = true;
    nub.style.transform = "translate(calc(-50% + " + Math.round(dx * 38) + "px), calc(-50% + " + Math.round(dy * 38) + "px))";
  };
  base.addEventListener("pointerdown", (e) => { joyId = e.pointerId; base.setPointerCapture(e.pointerId); setJoy(e); e.preventDefault(); });
  base.addEventListener("pointermove", (e) => { if (e.pointerId === joyId) setJoy(e); });
  const endJoy = (e) => {
    if (e.pointerId !== joyId) return;
    joyId = null; joy.x = 0; joy.y = 0; joy.active = false;
    nub.style.transform = "translate(-50%, -50%)";
  };
  base.addEventListener("pointerup", endJoy);
  base.addEventListener("pointercancel", endJoy);
  const fire = $("btnFire");
  fire.addEventListener("pointerdown", (e) => { touchFire = true; e.preventDefault(); });
  fire.addEventListener("pointerup", () => { touchFire = false; });
  fire.addEventListener("pointercancel", () => { touchFire = false; });
  fire.addEventListener("pointerleave", () => { touchFire = false; });
  $("btnAmmo").addEventListener("click", cycleAmmo);
  $("btnMine").addEventListener("click", tryDeployMine);
  $("btnSmoke").addEventListener("click", tryThrowSmoke);
  $("btnTrack").addEventListener("click", tryToggleTrack);
  $("btnSpecial").addEventListener("click", () => selectAmmo("special"));
  $("btnRepair").addEventListener("click", () => {
    if (!tryStartRepair()) say("🔧 Tracks are fine — REPAIR fixes a destroyed track in 3.0s standing still.");
  });
})();

/* gamepad connect/disconnect events */
window.addEventListener("gamepadconnected", (e) => {
  lastPadEvent = "gamepadconnected " + new Date().toLocaleTimeString() + " — " + e.gamepad.id;
  padBaselines.clear();
  if (G.screen === "battle") say("🎮 Controller connected: " + e.gamepad.id.slice(0, 44));
});
window.addEventListener("gamepaddisconnected", (e) => {
  lastPadEvent = "gamepaddisconnected " + new Date().toLocaleTimeString() + " — " + e.gamepad.id;
  padBaselines.clear();
  if (G.screen === "battle") say("🎮 Controller disconnected.");
});

/* ---------- lobby + panel wiring ---------- */
function syncToggles() {
  for (const id of ["tglAim", "tglAim2"]) $(id).setAttribute("aria-pressed", String(settings.aimAssist));
  for (const id of ["tglVib", "tglVib2"]) $(id).setAttribute("aria-pressed", String(settings.vibration));
  for (const id of ["tglSound", "tglSound2"]) $(id).setAttribute("aria-pressed", String(settings.sound));
  for (const id of ["tglGrain", "tglGrain2"]) $(id).setAttribute("aria-pressed", String(settings.filmGrain));
  document.querySelectorAll("[data-quality]").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.quality === settings.quality)));
  for (const [id, val] of [["volMaster", settings.volMaster], ["volMaster2", settings.volMaster],
      ["volSfx", settings.volSfx], ["volSfx2", settings.volSfx],
      ["volAmbient", settings.volAmbient], ["volAmbient2", settings.volAmbient]]) {
    $(id).value = val;
    $(id + "Val").textContent = val + "%";
  }
  $("btnMute").textContent = settings.sound ? "🔊" : "🔇";
}
document.addEventListener("click", (e) => {
  const mapBtn = e.target.closest("[data-map]");
  if (mapBtn) {
    settings.mapId = mapBtn.dataset.map;
    setMap(settings.mapId);
    saveSettings();
    renderLobby();
    return;
  }
  const mpMapBtn = e.target.closest("[data-mpmap]");
  if (mpMapBtn) {
    if (MP.role !== "host" || MP.phase === "match") return;
    MP.settings.mapId = mpMapBtn.dataset.mpmap;
    settings.mapId = MP.settings.mapId;
    setMap(settings.mapId);
    saveSettings();
    mpHostSettingsChanged();
    renderLobby();
    return;
  }
  const modeBtn = e.target.closest("[data-mode]");
  if (modeBtn) { settings.mode = modeBtn.dataset.mode; renderLobby(); return; }
  const tankBtn = e.target.closest("[data-tank]");
  if (tankBtn) { settings.tankId = tankBtn.dataset.tank; renderLobby(); mpSyncLocalProfile(); return; }
  const diffBtn = e.target.closest("#diffSeg button");
  if (diffBtn) { settings.difficulty = diffBtn.dataset.diff; renderLobby(); return; }
  const teamBtn = e.target.closest("#teamSeg button");
  if (teamBtn) { settings.team = teamBtn.dataset.team; renderLobby(); mpSyncLocalProfile(); return; }
  const upgBtn = e.target.closest("[data-upgrade]");
  if (upgBtn && !upgBtn.disabled) {
    const key = upgBtn.dataset.upgrade;
    if (profile.points > 0 && profile.upgrades[key] < 5) {
      profile.points--; profile.upgrades[key]++;
      saveProfile(); renderProfile();
    }
    return;
  }
  const skinBtn = e.target.closest("[data-skin]");
  if (skinBtn && !skinBtn.disabled) {
    profile.skin = skinBtn.dataset.skin;
    saveProfile(); renderProfile();
  }
});
$("callsign").addEventListener("input", (e) => { settings.callsign = e.target.value; mpSyncLocalProfile(); });
for (const id of ["camAngle", "camAngle2"]) {
  $(id).addEventListener("input", (e) => {
    settings.viewAngle = clamp(parseInt(e.target.value, 10) || 40, 30, 60);
    $("camAngle").value = settings.viewAngle;
    $("camAngle2").value = settings.viewAngle;
    $("camAngleVal").textContent = settings.viewAngle + "°";
    $("camAngleVal2").textContent = settings.viewAngle + "°";
    saveSettings();
  });
}
for (const id of ["tglAim", "tglAim2"]) $(id).addEventListener("click", () => {
  settings.aimAssist = !settings.aimAssist; saveSettings(); syncToggles();
});
for (const id of ["tglVib", "tglVib2"]) $(id).addEventListener("click", () => {
  settings.vibration = !settings.vibration; saveSettings(); syncToggles();
  if (settings.vibration) doRumble(220, 0.8, 0.6, 120);
});
for (const id of ["tglSound", "tglSound2"]) $(id).addEventListener("click", () => {
  settings.sound = !settings.sound; saveSettings(); syncToggles(); applyVolumes();
});
document.querySelectorAll("[data-quality]").forEach((b) => b.addEventListener("click", () => {
  settings.quality = b.dataset.quality;
  if (settings.quality === "auto") { Q.level = 2; Q.ema = 16.7; Q.slowMs = 0; Q.fastMs = 0; }
  saveSettings(); syncToggles(); resizeCanvas();
}));
for (const id of ["tglGrain", "tglGrain2"]) $(id).addEventListener("click", () => {
  settings.filmGrain = !settings.filmGrain; saveSettings(); syncToggles();
});
for (const [ids, key] of [[["volMaster", "volMaster2"], "volMaster"],
    [["volSfx", "volSfx2"], "volSfx"], [["volAmbient", "volAmbient2"], "volAmbient"]]) {
  for (const id of ids) $(id).addEventListener("input", (e) => {
    settings[key] = clamp(parseInt(e.target.value, 10) || 0, 0, 100);
    if (settings[key] > 0 && !settings.sound) settings.sound = true;
    saveSettings(); syncToggles(); applyVolumes();
  });
}
$("btnStart").addEventListener("click", startBattle);
$("btnDownload1").addEventListener("click", downloadStandalone);
$("btnDownload2").addEventListener("click", downloadStandalone);
$("btnPause").addEventListener("click", () => setPaused(true));
$("btnResume").addEventListener("click", () => setPaused(false));
$("btnRestart").addEventListener("click", () => {
  if (MP.active) {
    if (MP.role === "host") { setPaused(false); mpHostStartMatch(true); }
    else {
      $("pauseObjective").textContent = "Only the host can restart the match — ask them, or leave the room. The battle continues while this menu is open.";
      say("Only the host can restart the match.");
    }
    return;
  }
  setPaused(false); startBattle();
});
$("btnQuit").addEventListener("click", quitToLobby);
$("btnScores").addEventListener("click", () => toggleScores());
$("btnScoresClose").addEventListener("click", () => toggleScores(false));
$("btnMute").addEventListener("click", () => {
  settings.sound = !settings.sound; saveSettings(); syncToggles(); applyVolumes();
});
$("btnRematch").addEventListener("click", () => { if (MP.active) mpRematch(); else startBattle(); });
$("btnEndLobby").addEventListener("click", () => { if (MP.active) mpEndLobby(); else quitToLobby(); });
$("btnFocusPad").addEventListener("click", () => {
  try { window.focus(); } catch (e) { /* ignore */ }
  $("btnFocusPad").focus();
  $("focusMsg").textContent = "Focused. Now press A (or any button) on the controller and watch the status above.";
  $("focusMsg").className = "msg";
});
$("btnFullscreen").addEventListener("click", async () => {
  try {
    await document.documentElement.requestFullscreen();
    $("focusMsg").textContent = "Fullscreen on — click the game, then press any controller button and check the status.";
    $("focusMsg").className = "msg good";
  } catch (err) {
    $("focusMsg").textContent = "Fullscreen was refused by the embedding (" +
      (err instanceof Error ? err.message : String(err)) + "), so it can't help here. The downloaded file in Chrome/Edge is the reliable route.";
    $("focusMsg").className = "msg bad";
  }
});
$("btnTestVib").addEventListener("click", async () => {
  $("vibMsg").textContent = "Testing vibration…";
  $("vibMsg").className = "msg";
  const result = await testVibrationDetailed();
  $("vibMsg").textContent = result.message;
  $("vibMsg").className = "msg " + (result.ok ? "good" : "bad");
});
$("btnCalibrate").addEventListener("click", calStart);
$("btnCalCancel").addEventListener("click", calCancel);
$("btnCalReset").addEventListener("click", () => {
  padMapping = null;
  savePadMapping(null);
  $("calMsg").textContent = "Custom mapping removed — back to automatic detection.";
  $("calMsg").className = "msg";
  renderLobby();
});


/* ================================================================
   Game-menu screens + animated home backdrop
   ================================================================ */
let currentScreen = "home";
function showScreen(name) {
  currentScreen = name;
  for (const n of ["home", "play", "mp", "garage", "settings"]) {
    $("screen-" + n).classList.toggle("on", n === name);
  }
  menuNav.idx = -1;
  document.querySelectorAll(".pad-focus").forEach((el) => el.classList.remove("pad-focus"));
  window.scrollTo(0, 0);
  if (name === "mp") mpRenderRoom();
}
document.querySelectorAll("[data-go]").forEach((b) =>
  b.addEventListener("click", () => showScreen(b.dataset.go)));
$("btnGoPlay").addEventListener("click", () => showScreen("play"));
$("btnGoMp").addEventListener("click", () => showScreen("mp"));
$("btnGoGarage").addEventListener("click", () => showScreen("garage"));
$("btnGoSettings").addEventListener("click", () => showScreen("settings"));
window.addEventListener("keydown", (e) => {
  if (G.screen === "lobby" && e.code === "Escape" && currentScreen !== "home" &&
      !(e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT"))) showScreen("home");
});

/* procedural Normandy backdrop: sky, drifting clouds, bocage,
   village silhouette, fields, road, distant tanks + shell tracers */
function drawHomeBackdrop(now) {
  const c = $("homeCanvas");
  if (!c || currentScreen !== "home") return;
  const lobby = $("lobby");
  const w = lobby.clientWidth, h = Math.max(lobby.clientHeight, window.innerHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
  }
  const g = c.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const horizon = h * 0.42;
  const sky = g.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, "#4a83b4"); sky.addColorStop(0.42, "#84aec9");
  sky.addColorStop(0.7, "#ccd6c4"); sky.addColorStop(0.9, "#ecd9ac"); sky.addColorStop(1, "#f4dfae");
  g.fillStyle = sky; g.fillRect(0, 0, w, horizon + 2);
  /* sun */
  const sunX = w * 0.82, sunY = horizon * 0.34;
  const glow = g.createRadialGradient(sunX, sunY, 4, sunX, sunY, Math.max(w, h) * 0.5);
  glow.addColorStop(0, "rgba(255,240,196,0.85)"); glow.addColorStop(0.3, "rgba(255,226,165,0.3)");
  glow.addColorStop(1, "rgba(255,226,165,0)");
  g.fillStyle = glow; g.fillRect(0, 0, w, horizon);
  g.fillStyle = "rgba(255,250,224,0.95)";
  g.beginPath(); g.arc(sunX, sunY, 24, 0, Math.PI * 2); g.fill();
  /* drifting clouds */
  for (let layer = 0; layer < 2; layer++) {
    const drift = REDUCED_MOTION ? 0 : now * (layer ? 0.011 : 0.006);
    for (let i = 0; i < 7; i++) {
      const span = w + 420;
      const cx = (((i * 397 + layer * 211 + drift) % span) + span) % span - 210;
      const cy = 30 + layer * 44 + ((i * 47 + layer * 31) % 3) * 34;
      if (cy > horizon - 30) continue;
      const sc = layer ? 1.25 : 0.8;
      g.fillStyle = "rgba(168,184,198,0.55)"; /* cool belly */
      g.beginPath();
      g.ellipse(cx, cy + 9 * sc, 66 * sc, 13 * sc, 0, 0, Math.PI * 2);
      g.ellipse(cx + 46 * sc, cy + 12 * sc, 44 * sc, 10 * sc, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "rgba(255,252,244,0.9)";
      g.beginPath();
      g.ellipse(cx, cy, 62 * sc, 17 * sc, 0, 0, Math.PI * 2);
      g.ellipse(cx + 44 * sc, cy + 6 * sc, 44 * sc, 13 * sc, 0, 0, Math.PI * 2);
      g.ellipse(cx - 46 * sc, cy + 7 * sc, 40 * sc, 12 * sc, 0, 0, Math.PI * 2);
      g.ellipse(cx - 4 * sc, cy - 12 * sc, 34 * sc, 13 * sc, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "rgba(255,244,214,0.9)"; /* sunlit crown */
      g.beginPath();
      g.ellipse(cx - 6 * sc, cy - 14 * sc, 28 * sc, 8 * sc, -0.1, 0, Math.PI * 2);
      g.fill();
    }
  }
  /* distant ridge + village + church spire */
  g.fillStyle = "rgba(108,114,92,0.9)";
  g.beginPath(); g.moveTo(0, horizon + 2);
  for (let x = 0; x <= w; x += 42) {
    g.lineTo(x, horizon - 12 - 13 * (0.5 + 0.5 * Math.sin(x * 0.008 + 1.7)));
  }
  g.lineTo(w, horizon + 2); g.closePath(); g.fill();
  const vx = w * 0.16;
  for (let i = 0; i < 6; i++) {
    const hx = vx + i * 52, hh = 20 + ((i * 29) % 3) * 7;
    g.fillStyle = "rgba(150,136,108,0.95)"; /* stone walls */
    g.fillRect(hx, horizon - hh, 40, hh);
    g.fillStyle = "rgba(120,70,52,0.95)"; /* tiled roofs */
    g.beginPath();
    g.moveTo(hx - 3, horizon - hh); g.lineTo(hx + 20, horizon - hh - 13); g.lineTo(hx + 43, horizon - hh);
    g.closePath(); g.fill();
    g.fillStyle = "rgba(255,214,140,0.9)"; /* lit windows */
    g.fillRect(hx + 8, horizon - hh + 8, 5, 7);
    g.fillRect(hx + 26, horizon - hh + 8, 5, 7);
  }
  g.fillRect(vx + 150, horizon - 44, 24, 44);
  g.beginPath();
  g.moveTo(vx + 150, horizon - 44); g.lineTo(vx + 162, horizon - 82); g.lineTo(vx + 174, horizon - 44);
  g.closePath(); g.fill();
  /* fields in perspective bands */
  const bands = ["#8f8c5e", "#7e8056", "#9a9466", "#71754e", "#87835c", "#666c4c"];
  let y0 = horizon;
  for (let i = 0; i < bands.length; i++) {
    const bh = (h - horizon) * (0.07 + i * 0.045);
    g.fillStyle = bands[i];
    g.fillRect(0, y0, w, bh + 2);
    /* crop texture strokes + mottling in each field band */
    g.strokeStyle = i % 2 ? "rgba(240,230,170,0.14)" : "rgba(40,54,28,0.18)";
    g.lineWidth = 2;
    g.beginPath();
    for (let x = -20; x < w + 20; x += 46) {
      g.moveTo(x + i * 13, y0 + bh);
      g.lineTo(x + i * 13 + 26, y0 + 2);
    }
    g.stroke();
    g.fillStyle = "rgba(168,158,102,0.16)";
    for (let k = 0; k < 4; k++) {
      g.beginPath();
      g.ellipse(((k * 331 + i * 197) % Math.max(1, Math.round(w))), y0 + bh * 0.55,
        70 + k * 22, Math.max(4, bh * 0.3), 0, 0, Math.PI * 2);
      g.fill();
    }
    y0 += bh;
  }
  g.fillStyle = "#5c6248"; g.fillRect(0, y0, w, h - y0 + 2);
  /* dirt road sweeping to the village */
  g.fillStyle = "rgba(196,172,124,0.9)";
  g.beginPath();
  g.moveTo(w * 0.44, h); g.lineTo(w * 0.56, h);
  g.lineTo(w * 0.30, horizon + 4); g.lineTo(w * 0.26, horizon + 4);
  g.closePath(); g.fill();
  g.strokeStyle = "rgba(150,126,84,0.55)"; g.lineWidth = 3;
  g.beginPath(); g.moveTo(w * 0.475, h); g.lineTo(w * 0.275, horizon + 4); g.stroke();
  g.beginPath(); g.moveTo(w * 0.525, h); g.lineTo(w * 0.285, horizon + 4); g.stroke();
  /* distant tank silhouettes crawling the ridge road */
  const tankSil = (x, y, sc, dir, col) => {
    g.save(); g.translate(x, y); g.scale(dir * sc, sc); g.fillStyle = col;
    g.beginPath(); g.roundRect(-30, -9, 60, 10, 5); g.fill();
    g.beginPath();
    g.moveTo(-26, -9); g.lineTo(-14, -17); g.lineTo(18, -17); g.lineTo(28, -9);
    g.closePath(); g.fill();
    g.beginPath(); g.roundRect(-11, -26, 24, 10, 4); g.fill();
    g.fillRect(10, -24, 34, 3.6);
    g.restore();
  };
  const crawl = REDUCED_MOTION ? 0.3 : (now / 90000) % 1;
  tankSil(w * (0.08 + crawl * 0.5), horizon - 16, 0.55, 1, "rgba(58,64,44,0.9)");
  tankSil(w * (0.92 - crawl * 0.42), horizon - 30, 0.42, -1, "rgba(74,68,52,0.85)");
  tankSil(w * 0.68, h * 0.62, 0.9, -1, "rgba(66,74,48,0.75)");
  /* occasional shell tracer arcing over the fields */
  if (!REDUCED_MOTION) {
    const cyc = (now % 7000) / 7000;
    if (cyc < 0.32) {
      const t = cyc / 0.32;
      const sx = w * (0.12 + t * 0.62);
      const sy = horizon - 24 - Math.sin(t * Math.PI) * h * 0.17;
      const grad = g.createLinearGradient(sx - 90, sy + 26, sx, sy);
      grad.addColorStop(0, "rgba(255,190,90,0)"); grad.addColorStop(1, "rgba(255,220,150,0.95)");
      g.strokeStyle = grad; g.lineWidth = 3; g.lineCap = "round";
      g.beginPath(); g.moveTo(sx - 90, sy + 26); g.lineTo(sx, sy); g.stroke();
      g.fillStyle = "#fff3d0";
      g.beginPath(); g.arc(sx, sy, 3.2, 0, Math.PI * 2); g.fill();
    }
  }
  /* soft vignette so menu text stays readable */
  const vg = g.createRadialGradient(w / 2, h * 0.42, Math.min(w, h) * 0.34, w / 2, h * 0.5, Math.max(w, h) * 0.82);
  vg.addColorStop(0, "rgba(16,18,12,0)"); vg.addColorStop(1, "rgba(16,18,12,0.42)");
  g.fillStyle = vg; g.fillRect(0, 0, w, h);
}

/* ---------- boot ---------- */
$("padPanelSlotLobby").appendChild($("padPanel"));
setMap(settings.mapId);
renderLobby();
(function bootInvite() {
  MP.lastCode = (store.get("tank-last-room") || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (MP.lastCode) {
    $("mpJoinCode").value = MP.lastCode;
    $("mpLastRoom").textContent = "Last room: " + MP.lastCode;
  }
  let invite = "";
  try { invite = (new URLSearchParams(location.search).get("room") || ""); } catch (e) { invite = ""; }
  invite = invite.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  if (invite.length >= 4) {
    MP.view = "join";
    $("mpJoinCode").value = invite;
    showScreen("mp");
    if ((store.get("tank-callsign") || "").trim()) {
      mpSetStatus("Invite to room " + invite + " — joining…");
      setTimeout(() => mpJoinRoom(), 350);
    } else {
      mpSetStatus("You're invited to room " + invite + " — tap JOIN ROOM to play.", "good");
      mpRenderRoom();
    }
  }
})();
syncToggles();
resizeCanvas();
requestAnimationFrame(frame);

/* Test hooks (used to verify controller parsing/rumble with simulated
   pads; harmless in normal play). */
window.__tankTest = {
  parsePad, decodeHat, collectPadDiagnostics, testVibrationDetailed,
  rumblePad, effectParams, startBattle, quitToLobby, setPaused,
  audio: {
    unlock: audioUnlock, sfx,
    state: () => ({ ctx: !!AU.ctx, ctxState: AU.ctx ? AU.ctx.state : null,
      master: AU.master ? AU.master.gain.value : null,
      quality: settings.quality, qualityLevel: qualityLevel(),
      fps: Math.round(Q.fps), emaMs: Math.round(Q.ema * 10) / 10,
      particles: G.particles.length, particleBudget: particleBudget(),
      flashes: G.flashes.length, scorch: G.scorch.length,
      volMaster: settings.volMaster, volSfx: settings.volSfx, volAmbient: settings.volAmbient,
      filmGrain: settings.filmGrain, weather: G.weather }),
    setQuality: (q) => { settings.quality = q; saveSettings(); syncToggles(); resizeCanvas(); },
    setWeather: (w) => { G.weather = w; G.weatherUntil = performance.now() + 600000; },
    explodeAtPlayer: () => { if (G.player) explode(G.player.x + 120, G.player.y, true); },
  },
  getState: () => ({
    screen: G.screen, mode: G.mode, paused: G.paused,
    playerHp: G.player ? G.player.hp : null,
    playerDead: G.player ? G.player.dead : null,
    bots: G.bots.length, botsAlive: G.bots.filter((b) => b.hp > 0).length,
    score: Object.assign({}, G.score), endState: G.endState,
    padDetected: !!activePad, vibration: settings.vibration,
  }),
  setMode: (m) => { settings.mode = m; renderLobby(); },
  setMap: (id) => { settings.mapId = id; setMap(id); saveSettings(); renderLobby(); return CURMAP.id; },
  map: {
    get obstacles() { return OBSTACLES; },
    get trees() { return TREES; },
    get coverSpots() { return COVER_SPOTS; },
    get zones() { return ZONES; },
    get roads() { return ROADS; },
    collideCircle, pointBlocked, clearSpawn, coverAt, lineOfSight, shellBlocked,
    showScreen, screen: () => currentScreen,
    playerHidden: () => !!(G.player && G.player.hidden),
    teleportPlayer: (x, y, hull) => { if (G.player) { G.player.x = x; G.player.y = y; G.player.speed = 0;
      if (hull != null) { G.player.hull = hull; G.player.turret = hull; }
      driveReset(G.player, x, y, G.player.hull); } },
    damageObstacleAt: (x, y, dmg) => {
      let best = -1, bd = 1e9;
      OBSTACLES.forEach((o, oi) => {
        const d = Math.hypot(o.x + o.w / 2 - x, o.y + o.h / 2 - y);
        if (d < bd) { bd = d; best = oi; }
      });
      if (best >= 0) damageObstacle(best, dmg == null ? 9999 : dmg, true, {});
      return best >= 0 ? OBSTACLES[best].kind : null;
    },
    destroyedObstacles: () => [...G.destroyedObstacles].map((oi) => OBSTACLES[oi].kind),
    obstacleHpAt: (x, y) => {
      let best = -1, bd = 1e9;
      OBSTACLES.forEach((o, oi) => {
        const d = Math.hypot(o.x + o.w / 2 - x, o.y + o.h / 2 - y);
        if (d < bd) { bd = d; best = oi; }
      });
      return best >= 0 ? (G.obstacleHp[best] == null ? OBSTACLE_HP[OBSTACLES[best].kind] : G.obstacleHp[best]) : null;
    },
    current: () => CURMAP.id,
    list: () => Object.keys(MAPS),
    setMap: (id) => { settings.mapId = id; setMap(id); saveSettings(); renderLobby(); return CURMAP.id; },
    terrainFactor, onRoad, spawnPoint, extractFor,
    weather: () => G.weather,
    setWeather: (w) => { G.weather = w; G.weatherUntil = performance.now() + 600000; },
    barrels: () => G.barrels.map((b) => ({ x: b.x, y: b.y, dead: b.dead })),
    kits: () => G.kits.map((k) => ({ x: k.x, y: k.y })),
    kitRespawns: () => (G.kitRespawns || []).map((r) => ({ x: r.x, y: r.y, inMs: Math.max(0, Math.round(r.at - performance.now())) })),
    mines: () => G.mines.map((m) => ({ x: Math.round(m.x), y: Math.round(m.y), team: m.team,
      ownerId: m.ownerId, friendly: mineFriendly(m),
      armInMs: Math.max(0, Math.round((m.armAt || 0) - performance.now())) })),
    props: () => ({ total: (CURMAP.props || []).length,
      byQuality: [0, 1, 2].map((q) => propsForQuality(CURMAP, q).length),
      types: [...new Set((CURMAP.props || []).map((p) => p.type))] }),
    playerDrive: () => G.player ? {
      speed: Math.round(G.player.speed || 0), turnRate: Math.round((G.player.turnRate || 0) * 1000) / 1000,
      trackL: Math.round(G.player.trackL || 0), trackR: Math.round(G.player.trackR || 0),
      treadL: Math.round(G.player.treadL || 0), treadR: Math.round(G.player.treadR || 0),
      latSlip: Math.round((G.player.latSlip || 0) * 10) / 10,
      pitch: Math.round((G.player.pitch || 0) * 1000) / 1000,
      roll: Math.round((G.player.roll || 0) * 1000) / 1000,
      healing: !!G.player.healOver,
    } : null,
    structures: () => G.structures.map((st) => ({ kind: st.kind, team: st.team, hp: st.hp, x: st.x, y: st.y })),
    crates: () => G.crates.map((c) => ({ x: c.x, y: c.y, home: c.home, state: c.state })),
    trucks: () => G.trucks.map((t) => ({ x: Math.round(t.x), y: Math.round(t.y), hp: Math.round(t.hp), done: t.done })),
    playerPos: () => G.player ? { x: Math.round(G.player.x), y: Math.round(G.player.y), speed: Math.round(G.player.speed || 0) } : null,
    botsPos: () => G.bots.map((b) => ({ name: b.name, team: b.team, x: Math.round(b.x), y: Math.round(b.y), hp: Math.round(b.hp), boss: !!b.boss })),
  },
  hurtPlayerForTest: (dmg, crit) => { if (G.player) { G.player.protectUntil = 0; hurtPlayer(dmg, G.enemy, !!crit); } },
  mine: {
    deploy: (x, y, team, ownerId) => deployMine(x, y, team || G.enemy, ownerId || null),
    armAll: () => { G.mines.forEach((m) => { m.armAt = 1; m.at = 1 - MINE_ARM_MS; }); return G.mines.length; },
    allowed: (x, y) => mineSpotAllowed(x, y),
    list: () => G.mines.map((m) => ({ x: Math.round(m.x), y: Math.round(m.y), team: m.team })),
  },
  juice: () => ({ killFeed: G.killFeed.map((f) => f.text), medal: G.medal,
    streak: G.killStreak, bestStreak: G.bestStreak, pings: G.pings.length }),
  drive: {
    /* simulate the shared tracked-drive model on a dummy tank */
    simulate: (tankId) => {
      const def = tankById(tankId || settings.tankId || "sherman");
      const dt = 1 / 60;
      const mk = () => driveReset({ x: 1200, y: 500, hull: 0, turret: 0, def, scale: 1 }, 1200, 500, 0);
      /* accelerate 3s, then coast to stop */
      const e = mk();
      let t90 = null;
      for (let i = 0; i < 180; i++) {
        driveStep(e, def, dt, { throttle: 1, turn: 0 });
        if (t90 == null && e.speed > def.speed * 0.9) t90 = Math.round(i * dt * 100) / 100;
      }
      const topSpeed = Math.round(e.speed);
      const stopX = e.x;
      let stopT = 0;
      for (let i = 0; i < 240 && Math.abs(e.speed) > 0.5; i++) { driveStep(e, def, dt, { throttle: 0, turn: 0 }); stopT += dt; }
      const stopDist = Math.round(e.x - stopX);
      /* pivot turn rate vs moving turn rate + per-track speeds */
      const piv = mk();
      for (let i = 0; i < 90; i++) driveStep(piv, def, dt, { throttle: 0, turn: 1 });
      const mov = mk();
      for (let i = 0; i < 180; i++) driveStep(mov, def, dt, { throttle: 1, turn: 0 });
      for (let i = 0; i < 90; i++) driveStep(mov, def, dt, { throttle: 1, turn: 1 });
      /* lateral grip: shove sideways, measure residual slip */
      const lat = mk();
      lat.vx = 0; lat.vy = 130; /* pure sideways velocity, hull east */
      let maxLatAfter = 0;
      for (let i = 0; i < 30; i++) {
        driveStep(lat, def, dt, { throttle: 0, turn: 0 });
        if (i > 8) maxLatAfter = Math.max(maxLatAfter, Math.abs(lat.latSlip));
      }
      return {
        tank: def.id, defSpeed: def.speed, defTurn: def.turn,
        topSpeed, timeTo90Pct: t90,
        stopDist, stopTime: Math.round(stopT * 100) / 100,
        pivotTurnRate: Math.round(piv.turnRate * 1000) / 1000,
        movingTurnRate: Math.round(mov.turnRate * 1000) / 1000,
        pivotTrackL: Math.round(piv.trackL), pivotTrackR: Math.round(piv.trackR),
        movingTrackL: Math.round(mov.trackL), movingTrackR: Math.round(mov.trackR),
        movingSpeedInTurn: Math.round(mov.speed),
        treadDiffInTurn: Math.round(mov.treadL - mov.treadR),
        lateralSlipAfterShove: Math.round(maxLatAfter * 10) / 10,
        lateralDriftTotal: Math.round(Math.abs(lat.y - 500) * 10) / 10,
      };
    },
    routeClearance: (mapId) => {
      const map = mapId ? MAPS[mapId] : CURMAP;
      const solids = map.obstacles.filter((o) => SOLID_KINDS.has(o.kind));
      return map.routes.map((route) => {
        let min = 1e9;
        for (let i = 0; i < route.pts.length - 1; i++) {
          const [ax, ay] = route.pts[i], [bx, by] = route.pts[i + 1];
          const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 5));
          for (let s = 0; s <= steps; s++) {
            const x = ax + (bx - ax) * s / steps, y = ay + (by - ay) * s / steps;
            for (const o of solids) {
              const dx = Math.max(o.x - x, 0, x - (o.x + o.w));
              const dy = Math.max(o.y - y, 0, y - (o.y + o.h));
              const d = Math.hypot(dx, dy);
              if (d < min) min = d;
            }
          }
        }
        let craterClear = 1e9;
        for (let i = 0; i < route.pts.length - 1; i++) {
          const [ax, ay] = route.pts[i], [bx, by] = route.pts[i + 1];
          const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 5));
          for (let s2 = 0; s2 <= steps; s2++) {
            const x = ax + (bx - ax) * s2 / steps, y = ay + (by - ay) * s2 / steps;
            craterClear = Math.min(craterClear, craterDist(x, y) - CRATER.r);
          }
        }
        return { id: route.id, role: route.role, minClearance: Math.round(min * 10) / 10,
          craterClearance: Math.round(craterClear) };
      });
    },
  },
  tactical: {
    routes: () => (CURMAP.routes || []).map((r) => ({ id: r.id, role: r.role, name: r.name, pts: r.pts })),
    elevationAt, hullDownFactor, lineOfSight, separateTanks, pointBlocked,
    glStats: () => GL3D.stats(),
    setBot: (i, x, y, hull) => { const b = G.bots[i]; if (b) { b.x = x; b.y = y; if (hull != null) { b.hull = hull; b.turret = hull; } driveReset(b, x, y, b.hull); } },
    setPlayer: (x, y, hull, speed) => { const pl = G.player; if (pl) { pl.x = x; pl.y = y; if (hull != null) { pl.hull = hull; pl.turret = hull; G.chaseAngle = hull; } driveReset(pl, x, y, pl.hull); if (speed != null) pl.speed = speed; } },
    /* fast-forward a solo match, sampling engagement distances */
    simulate: (seconds) => {
      const dt = 1 / 30, steps = Math.round(seconds / dt);
      let samples = 0, distSum = 0, close = 0, minDist = 1e9, overlaps = 0;
      for (let i = 0; i < steps; i++) {
        const now = performance.now() + i * dt * 1000;
        updateBots(dt, now);
        const ov = separateTanks([G.player, ...G.bots]);
        if (ov > 2) overlaps++;
        updateShells(dt);
        updateTacticalSolo(dt, performance.now());
        updateMode(dt, performance.now());
        if (i % 15 === 0) {
          for (const b of G.bots) {
            if (b.hp <= 0 || b.team === G.team) continue;
            const d = dist2(b.x, b.y, G.player.x, G.player.y);
            samples++; distSum += d; if (d < 180) close++;
            if (d < minDist) minDist = d;
          }
        }
        if (G.endState) break;
      }
      return { samples, avgEnemyDist: samples ? Math.round(distSum / samples) : null,
        closeFrac: samples ? Math.round(close / samples * 1000) / 1000 : null,
        minDist: Math.round(minDist), overlapFrames: overlaps,
        playerHp: Math.round(G.player.hp), botsAlive: G.bots.filter((b) => b.hp > 0).length,
        score: Object.assign({}, G.score) };
    },
  },
  tactical2: {
    crater: CRATER, tac: TAC, inSmoke, craterDist, inCraterKill, trackZone,
    throwSmoke: tryThrowSmoke, toggleTrack: tryToggleTrack, selectAmmo,
    startRepair: tryStartRepair, deployMine: tryDeployMine, cycleAmmo,
    state: () => {
      const now = performance.now();
      const ent = (e) => e ? {
        id: e.id || "player", name: e.name, team: e.team,
        x: Math.round(e.x), y: Math.round(e.y), hp: Math.round(e.hp), maxHp: e.maxHp,
        dead: !!e.dead || e.hp <= 0, eliminated: !!e.eliminated,
        respawnIn: Math.round((e.respawnIn || 0) * 100) / 100,
        trackBroken: !!e.trackBroken, trackSide: e.trackSide, repairing: !!e.repairing,
        repairT: Math.round((e.repairT || 0) * 100) / 100, trackArmed: !!e.trackArmed,
        falling: !!e.falling, deathCause: e.deathCause,
        smokeCd: Math.max(0, Math.round((e.smokeCdUntil || 0) - now)),
        specialCd: Math.max(0, Math.round((e.specialCdUntil || 0) - now)),
        trackCd: Math.max(0, Math.round((e.trackCdUntil || 0) - now)),
        mineCd: Math.max(0, Math.round((e.mineCdUntil || 0) - now)),
        kx: Math.round(e.kx || 0), ky: Math.round(e.ky || 0),
        craterD: Math.round(craterDist(e.x, e.y)),
      } : null;
      return {
        player: ent(G.player), bots: G.bots.map(ent),
        ammo: Object.assign({}, G.ammo), ammoType: G.ammoType, mineCount: G.mineCount,
        activeMines: activeMinesOf("player"),
        grenades: G.grenades.map((g) => ({ x: Math.round(g.x), y: Math.round(g.y),
          tx: Math.round(g.tx), ty: Math.round(g.ty), t: Math.round(g.t * 100) / 100, dur: g.dur })),
        smokes: G.smokes.map((sm) => ({ x: Math.round(sm.x), y: Math.round(sm.y),
          r: Math.round(smokeRadius(sm, now)), kind: sm.kind || "shell",
          remainMs: Math.max(0, Math.round(sm.until - now)) })),
        shells: G.shells.map((sh) => ({ ammo: sh.ammo, track: !!sh.track, ownerId: sh.ownerId })),
        killFeed: G.killFeed.map((f) => f.text),
        score: Object.assign({}, G.score), endState: G.endState,
      };
    },
    setBotHp: (i, hp) => { const b = G.bots[i]; if (b) { b.hp = hp; b.maxHp = Math.max(b.maxHp, hp); b.protectUntil = 0; } },
    setPlayerHp: (hp) => { if (G.player) { G.player.hp = hp; G.player.protectUntil = 0; } },
    knockbackBot: (i, power, fromX, fromY, attackerId) => {
      const b = G.bots[i]; if (b) applyKnockback(b, fromX, fromY, power, attackerId || "player");
    },
    knockbackPlayer: (power, fromX, fromY, attackerId) => {
      if (G.player) applyKnockback(G.player, fromX, fromY, power, attackerId || null);
    },
    breakTrackBot: (i, side) => { const b = G.bots[i]; return b ? breakTrack(b, side || 1, true) : false; },
    breakTrackPlayer: (side) => G.player ? breakTrack(G.player, side || 1, false) : false,
    spawnShell: (o) => {
      o = o || {};
      const sh = { x: o.x, y: o.y, vx: o.vx || 0, vy: o.vy || 0,
        team: o.team || G.team, damage: o.damage || 90,
        owner: o.owner || "player", ownerId: o.ownerId || "player",
        life: o.life || 1.8, ammo: o.ammo || "ap", track: !!o.track,
        fromX: o.fromX != null ? o.fromX : o.x - (o.vx || 0), fromY: o.fromY != null ? o.fromY : o.y - (o.vy || 0),
        z: 27 };
      G.shells.push(sh);
      return sh;
    },
    step: (seconds) => {
      const dt = 1 / 30, steps = Math.round(seconds / dt);
      for (let i = 0; i < steps; i++) {
        const now = performance.now();
        if (!MP.active) {
          updatePlayer(dt, now, null);
          updateBots(dt, now);
          separateTanks([G.player, ...G.bots]);
          updateShells(dt);
          updateTacticalSolo(dt, now);
          updateMode(dt, now);
        } else if (MP.role === "host") {
          mpHostStep(dt, now);
        }
        if (G.endState) break;
      }
    },
    mpSanitizeInput, mpSerializeEntity: (e) => mpSerializeEntity(e, performance.now()),
    mpDamageEntity, mpCraterCheck: () => mpCraterCheck(performance.now()),
    mpLive: () => MP.entities,
    mpEntities: () => MP.entities.map((e) => ({ id: e.id, name: e.name, team: e.team,
      hp: Math.round(e.hp), dead: !!e.dead, trackBroken: !!e.trackBroken,
      repairing: !!e.repairing, falling: !!e.falling, deathCause: e.deathCause,
      ammo: Object.assign({}, e.ammo), mineCount: e.mineCount })),
  },
  mp: {
    createRoom: mpCreateRoom,
    inviteText: (code) => mpInviteText(code),
    showScreen,
    joinRoom: (code) => { $("mpJoinCode").value = code; mpJoinRoom(); },
    startMatch: () => mpHostStartMatch(false),
    leaveRoom: mpLeaveRoom,
    hostOnConn: mpHostOnConn,
    applyLobby: (lobby) => mpApplyLobby(lobby),
    debugHost: () => { /* simulated host room for UI verification without a live peer */
      MP.active = true; MP.role = "host"; MP.code = "TESTX"; MP.myId = "host"; MP.phase = "lobby";
      MP.players = [{ id: "host", name: settings.callsign || "Host", team: "blue",
        tankId: settings.tankId, ready: true, host: true, ping: 0 }];
      mpRenderRoom();
    },
    setSettings: (patch) => { Object.assign(MP.settings, patch || {}); if (MP.role === "host") mpBroadcastLobby(); mpRenderRoom(); },
    setReady: (v) => { const me = mpLocalPlayer(); if (me) { me.ready = !!v; mpSyncLocalProfile(); } },
    getState: () => ({
      active: MP.active, role: MP.role, code: MP.code, phase: MP.phase, myId: MP.myId,
      settings: Object.assign({}, MP.settings),
      players: MP.players.map((pl) => ({ id: pl.id, name: pl.name, team: pl.team, tankId: pl.tankId, ready: !!pl.ready, host: !!pl.host, ping: pl.ping })),
      entities: MP.viewEntities.map((e) => ({ id: e.id, name: e.name, team: e.team, human: !!e.human, isAI: !!e.isAI,
        x: Math.round(e.x), y: Math.round(e.y), hp: Math.round(e.hp), kills: e.kills, dead: !!e.dead })),
      score: Object.assign({}, G.score), pingMs: MP.pingMs,
      conns: MP.conns.size, effectiveAi: mpEffectiveAiCount(), clientId: MP.clientId,
      playerHp: G.player ? Math.round(G.player.hp) : null,
      playerPos: G.player ? { x: Math.round(G.player.x), y: Math.round(G.player.y) } : null,
      screen: G.screen, endState: G.endState, status: MP.status,
      shells: G.shells.length, feed: G.feed.map((f) => f.text),
      ammo: Object.assign({}, G.ammo), mineCount: G.mineCount,
    }),
  },
};
