/* ================================================================
   Settings + lobby state  [FILE: assets/js/03-settings-lobby.js]
   ================================================================ */
const settings = {
  mode: "classic", difficulty: "normal", tankId: "sherman", team: "blue",
  mapId: MAPS[store.get("tank-map")] ? store.get("tank-map") : "normandy",
  callsign: store.get("tank-callsign") || "",
  viewAngle: clamp(parseInt(store.get("tank-cam-angle") || "40", 10) || 40, 30, 60),
  aimAssist: store.get("tank-aim-assist") !== "off",
  vibration: store.get("tank-vibration") !== "off",
  sound: store.get("tank-sound") !== "off",
  quality: ["auto","high","low"].includes(store.get("tank-quality")) ? store.get("tank-quality") : "auto",
  filmGrain: store.get("tank-grain") !== "off",
  volMaster: clamp(parseInt(store.get("tank-vol-master") || "85", 10) || 0, 0, 100),
  volSfx: clamp(parseInt(store.get("tank-vol-sfx") || "90", 10) || 0, 0, 100),
  volAmbient: clamp(parseInt(store.get("tank-vol-ambient") || "70", 10) || 0, 0, 100),
};
/* graphics quality: Auto watches frame time and steps down/up */
const Q = { level: (window.innerWidth < 820 || (window.matchMedia && matchMedia("(pointer: coarse)").matches)) ? 1 : 2,
  ema: 16.7, slowMs: 0, fastMs: 0, fps: 60 };
function qualityLevel() { return settings.quality === "low" ? 0 : settings.quality === "high" ? 2 : Q.level; }
function qualityDpr() {
  const d = window.devicePixelRatio || 1;
  return Math.min(qualityLevel() === 2 ? 1.35 : qualityLevel() === 1 ? 1.1 : 0.75, d);
}
function particleBudget() { return qualityLevel() === 2 ? 460 : qualityLevel() === 1 ? 280 : 150; }
function qualityTick(dtMs) {
  Q.ema += (dtMs - Q.ema) * 0.05;
  Q.fps = Q.ema > 0 ? 1000 / Q.ema : 60;
  if (settings.quality !== "auto") return;
  if (Q.ema > 21) { Q.slowMs += dtMs; Q.fastMs = 0; }
  else if (Q.ema < 12.8) { Q.fastMs += dtMs; Q.slowMs = 0; }
  else { Q.slowMs = 0; Q.fastMs = 0; }
  if (Q.slowMs > 1100 && Q.level > 0) { Q.level--; Q.slowMs = 0; resizeCanvas(); }
  else if (Q.fastMs > 11000 && Q.level < 2) { Q.level++; Q.fastMs = 0; resizeCanvas(); }
}
function saveSettings() {
  store.set("tank-map", settings.mapId);
  store.set("tank-callsign", settings.callsign);
  store.set("tank-cam-angle", String(settings.viewAngle));
  store.set("tank-aim-assist", settings.aimAssist ? "on" : "off");
  store.set("tank-vibration", settings.vibration ? "on" : "off");
  store.set("tank-sound", settings.sound ? "on" : "off");
  store.set("tank-quality", settings.quality);
  store.set("tank-grain", settings.filmGrain ? "on" : "off");
  store.set("tank-vol-master", String(settings.volMaster));
  store.set("tank-vol-sfx", String(settings.volSfx));
  store.set("tank-vol-ambient", String(settings.volAmbient));
}

/* tank hull/turret outlines (shared by lobby preview + battlefield) */
function hullPoly(def) {
  const L = def.hullL / 2, W = def.hullW / 2;
  switch (def.id) {
    case "is2": return [[L,0],[L-14,-W],[-L+8,-W],[-L,-W+7],[-L,W-7],[-L+8,W],[L-14,W]];
    case "t34": return [[L,-W+9],[L-16,-W],[-L+12,-W],[-L,-W+10],[-L,W-10],[-L+12,W],[L-16,W],[L,W-9]];
    case "tiger": return [[L,-W+5],[L-5,-W],[-L+5,-W],[-L,-W+5],[-L,W-5],[-L+5,W],[L-5,W],[L,W-5]];
    case "sherman": return [[L,-W+10],[L-8,-W+3],[L-18,-W],[-L+10,-W],[-L,-W+8],[-L,W-8],[-L+10,W],[L-18,W],[L-8,W-3],[L,W-10]];
    default: return [[L,-W+7],[L-9,-W],[-L+7,-W],[-L,-W+7],[-L,W-7],[-L+7,W],[L-9,W],[L,W-7]];
  }
}
function turretPoly(def) {
  const R = def.turretR, pts = [];
  if (def.id === "panzer4" || def.id === "cromwell") {
    return [[R,-R*0.55],[R*0.55,-R*0.95],[-R*0.9,-R*0.9],[-R*1.15,-R*0.4],[-R*1.15,R*0.4],[-R*0.9,R*0.9],[R*0.55,R*0.95],[R,R*0.55]];
  }
  if (def.id === "tiger") {
    return [[R,-R*0.62],[R*0.6,-R],[-R*0.55,-R],[-R*1.05,-R*0.55],[-R*1.05,R*0.55],[-R*0.55,R],[R*0.6,R],[R,R*0.62]];
  }
  if (def.id === "t34") {
    return [[R*1.05,0],[R*0.45,-R*0.95],[-R*0.75,-R*0.85],[-R*1.1,0],[-R*0.75,R*0.85],[R*0.45,R*0.95]];
  }
  const rear = def.id === "is2" ? 1.25 : 1.12;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    pts.push([Math.cos(a) * R * (Math.cos(a) < 0 ? rear : 1.02), Math.sin(a) * R * 0.94]);
  }
  return pts;
}
const WHEELS = { sherman:{n:6,r:3.6}, panzer4:{n:8,r:3}, t34:{n:5,r:5}, tiger:{n:8,r:4.2}, cromwell:{n:5,r:5}, is2:{n:6,r:4.4} };

function drawTankPreview(canvas, def, team, scale) {
  const g = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  g.clearRect(0, 0, W, H);
  g.save(); g.translate(W / 2 - 8, H / 2); const _sc = scale || 1.15; g.scale(_sc, _sc);
  const L = def.hullL, Wd = def.hullW;
  g.fillStyle = "rgba(0,0,0,0.35)";
  g.beginPath(); g.ellipse(4, 5, L * 0.56, Wd * 0.62, 0, 0, Math.PI * 2); g.fill();
  for (const s of [-1, 1]) {
    g.fillStyle = "#2b2b27";
    g.beginPath(); g.roundRect(-L / 2, s * (Wd / 2) - (s > 0 ? 0 : 10), L, 10, 5); g.fill();
    const wh = WHEELS[def.id] || { n: 6, r: 4 };
    for (let i = 0; i < wh.n; i++) {
      const wx = -L / 2 + 7 + (i * (L - 14)) / Math.max(1, wh.n - 1);
      const wy = s * (Wd / 2) + (s > 0 ? 5 : -5);
      g.fillStyle = "#4c4c44";
      g.beginPath(); g.arc(wx, wy, wh.r, 0, Math.PI * 2); g.fill();
      g.fillStyle = "#2e2e2a";
      g.beginPath(); g.arc(wx, wy, wh.r * 0.45, 0, Math.PI * 2); g.fill();
    }
    g.strokeStyle = "rgba(0,0,0,0.55)"; g.lineWidth = 1.4;
    g.beginPath();
    for (let tx = -L / 2 + 3; tx < L / 2 - 2; tx += 5) {
      g.moveTo(tx, s > 0 ? Wd / 2 + 1 : -Wd / 2 - 9);
      g.lineTo(tx, s > 0 ? Wd / 2 + 9 : -Wd / 2 - 1);
    }
    g.stroke();
  }
  const poly = (pts, fill) => {
    g.beginPath();
    pts.forEach((p, i) => (i === 0 ? g.moveTo(p[0], p[1]) : g.lineTo(p[0], p[1])));
    g.closePath(); g.fillStyle = fill; g.fill();
  };
  poly(hullPoly(def), def.color);
  g.fillStyle = def.dark; g.fillRect(-L / 2 + 4, -Wd / 2 + 5, 15, Wd - 10);
  if (def.id === "panzer4" || def.id === "tiger") {
    g.fillStyle = def.dark;
    g.fillRect(-L / 2 + 3, -Wd / 2 - 3.5, L - 6, 4);
    g.fillRect(-L / 2 + 3, Wd / 2 - 0.5, L - 6, 4);
    for (const spot of [[-16,-8],[4,9],[18,-6]]) {
      g.fillStyle = "rgba(74,92,52,0.75)";
      g.beginPath(); g.ellipse(spot[0], spot[1], 9, 5.5, 0.7, 0, Math.PI * 2); g.fill();
    }
  }
  if (def.id === "t34" || def.id === "is2") {
    for (const dy of [-Wd / 4, Wd / 4]) {
      g.fillStyle = "#3d4c2e";
      g.beginPath(); g.roundRect(-L / 2 - 3, dy - 5, 9, 10, 3); g.fill();
    }
  }
  g.fillStyle = TEAM_COLORS[team]; g.fillRect(L / 2 - 17, -Wd / 2 + 4, 7, Wd - 8);
  const bw = def.id === "is2" || def.id === "tiger" ? 4.4 : 3.4;
  g.fillStyle = "#33362c";
  g.beginPath();
  g.moveTo(0, -bw); g.lineTo(def.barrel, -bw * 0.62); g.lineTo(def.barrel, bw * 0.62); g.lineTo(0, bw);
  g.closePath(); g.fill();
  if (["panzer4","tiger","is2","cromwell"].includes(def.id)) g.fillRect(def.barrel - 9, -bw - 1.6, 9, (bw + 1.6) * 2);
  poly(turretPoly(def), def.color);
  g.strokeStyle = TEAM_COLORS[team]; g.lineWidth = 3;
  g.beginPath();
  turretPoly(def).forEach((p, i) => (i === 0 ? g.moveTo(p[0] * 0.88, p[1] * 0.88) : g.lineTo(p[0] * 0.88, p[1] * 0.88)));
  g.closePath(); g.stroke();
  g.fillStyle = def.dark;
  g.beginPath(); g.arc(-3, -def.turretR * 0.32, 4.6, 0, Math.PI * 2); g.fill();
  g.strokeStyle = "rgba(0,0,0,0.5)"; g.lineWidth = 1.2;
  g.beginPath(); g.arc(-3, -def.turretR * 0.32, 4.6, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(2, def.turretR * 0.42, 3.4, 0, Math.PI * 2); g.stroke();
  /* roof MG + antenna + stowage */
  g.strokeStyle = "#26281f"; g.lineWidth = 2;
  g.beginPath(); g.moveTo(-6, -def.turretR * 0.32); g.lineTo(9, -def.turretR * 0.32); g.stroke();
  g.strokeStyle = "rgba(30,30,28,0.85)"; g.lineWidth = 1;
  g.beginPath(); g.moveTo(-def.turretR * 0.8, def.turretR * 0.5);
  g.quadraticCurveTo(-def.turretR * 1.5, def.turretR * 1.1, -def.turretR * 2.1, def.turretR * 1.25); g.stroke();
  g.fillStyle = def.dark;
  g.fillRect(-L / 2 + 6, -7, 9, 6); g.fillRect(-L / 2 + 6, 2, 9, 6);
  /* weathered paint: dust film, mud spatter, panel lines */
  for (let i = 0; i < 9; i++) {
    const px = -L / 2 + 5 + hash2(def.hullL, i * 7.3) * (L - 10);
    const py = (hash2(i * 3.9, def.hullW) - 0.5) * (Wd - 8);
    g.fillStyle = i % 2 ? "rgba(196,172,124,0.32)" : "rgba(92,72,46,0.3)";
    g.beginPath(); g.ellipse(px, py, 3.6 + hash2(i, 4) * 4.4, 2.4 + hash2(4, i) * 2.6, hash2(i, 9) * 3, 0, Math.PI * 2); g.fill();
  }
  g.strokeStyle = "rgba(24,26,20,0.4)"; g.lineWidth = 1.1;
  g.beginPath();
  g.moveTo(-L / 2 + 12, -Wd / 2 + 4); g.lineTo(-L / 2 + 12, Wd / 2 - 4);
  g.moveTo(L / 2 - 22, -Wd / 2 + 4); g.lineTo(L / 2 - 22, Wd / 2 - 4);
  g.stroke();
  for (const sd of [-1, 1]) for (let i = 0; i < 5; i++) { /* mud on track tops */
    g.fillStyle = "rgba(96,74,48,0.55)";
    g.beginPath();
    g.arc(-L / 2 + 8 + i * (L - 16) / 4, sd * (Wd / 2 + 5), 3.6, 0, Math.PI * 2);
    g.fill();
  }
  /* sun glint */
  g.fillStyle = "rgba(255,244,205,0.16)";
  g.beginPath(); g.ellipse(-2, -def.turretR * 0.45, def.turretR * 0.8, def.turretR * 0.3, -0.4, 0, Math.PI * 2); g.fill();
  if (def.id === "panzer4" || def.id === "tiger") {
    g.fillStyle = "rgba(240,238,230,0.92)";
    const cx = 1, cy = def.turretR * 0.1;
    g.fillRect(cx - 1.6, cy - 6, 3.2, 12); g.fillRect(cx - 6, cy - 1.6, 12, 3.2);
    g.fillStyle = "rgba(30,30,30,0.9)";
    g.fillRect(cx - 0.8, cy - 5, 1.6, 10); g.fillRect(cx - 5, cy - 0.8, 10, 1.6);
  }
  if (def.id === "t34" || def.id === "is2") {
    g.fillStyle = "rgba(190,50,40,0.95)"; g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 === 0 ? 6 : 2.5;
      const px = 2 + Math.cos(a) * r, py = Math.sin(a) * r;
      if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    g.closePath(); g.fill();
  }
  if (def.id === "cromwell") {
    g.fillStyle = "#2e4a7a"; g.beginPath(); g.arc(2, 0, 6, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#e8e4d8"; g.beginPath(); g.arc(2, 0, 4, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#b03a30"; g.beginPath(); g.arc(2, 0, 2, 0, Math.PI * 2); g.fill();
  }
  if (def.id === "sherman") {
    g.fillStyle = "rgba(245,245,240,0.92)"; g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 === 0 ? 6.4 : 2.7;
      const px = 3 + Math.cos(a) * r, py = Math.sin(a) * r;
      if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    g.closePath(); g.fill();
  }
  g.restore();
}

function statBar(label, frac, display) {
  return '<div class="stat"><span>' + label + '</span><span class="bar"><i style="width:' +
    Math.round(clamp(frac, 0, 1) * 100) + '%"></i></span><span>' + display + "</span></div>";
}
/* minimap-style preview drawn from the same map data the battle uses */
function drawMapPreview(canvas, map) {
  const g = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  const sx = W / WORLD.w, sy = H / WORLD.h;
  const desert = map.id === "desert";
  g.fillStyle = desert ? "#dcb87e" : "#55653a"; g.fillRect(0, 0, W, H);
  /* terrain patchwork so the card reads like the battlefield */
  const patchCols = desert
    ? ["#e3c189", "#d4ae72", "#e8c992", "#d9b47e", "#cfa96e"]
    : ["#5d6c3e", "#66713c", "#55653a", "#71804a", "#7d7f47"];
  for (let gy = 0; gy < WORLD.h; gy += 190)
    for (let gx = 0; gx < WORLD.w; gx += 260) {
      g.fillStyle = patchCols[Math.abs((gx * 7 + gy * 13) >> 4) % patchCols.length];
      g.fillRect(gx * sx, gy * sy, 260 * sx, 190 * sy);
    }
  if (desert) {
    g.fillStyle = "#c2a071"; g.fillRect(650 * sx, 0, 1100 * sx, 620 * sy);
    g.strokeStyle = "rgba(178,140,84,0.55)"; g.lineWidth = 1.4;
    for (let i = 0; i < 9; i++) { /* dune crest curves */
      const yy = (1020 + i * 58) * sy;
      g.beginPath();
      for (let x = 560; x <= 1900; x += 120) {
        const px = x * sx, py = yy + Math.sin(x * 0.01 + i * 2) * 3;
        if (x === 560) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.stroke();
    }
    g.fillStyle = "#3d7d8c";
    for (const pond of [[150,1180,72,44]]) {
      g.beginPath(); g.ellipse(pond[0] * sx, pond[1] * sy, pond[2] * sx, pond[3] * sy, 0, 0, Math.PI * 2); g.fill();
    }
  } else {
    g.fillStyle = "#35637e"; g.fillRect(0, 0, W, 188 * sy);
    g.fillStyle = "#c9b184"; g.fillRect(0, 188 * sy, W, 150 * sy);
  }
  g.lineCap = "round";
  for (const pass of [0, 1]) { /* dark casing, then worn surface */
    g.strokeStyle = pass === 0
      ? (desert ? "rgba(128,96,60,0.9)" : "rgba(96,84,58,0.9)")
      : (desert ? "rgba(226,198,150,0.95)" : "rgba(220,205,160,0.9)");
    g.lineWidth = pass === 0 ? 3.6 : 2.2;
    for (const road of map.roads) {
      g.beginPath();
      road.pts.forEach((pt, i) => (i === 0 ? g.moveTo(pt[0] * sx, pt[1] * sy) : g.lineTo(pt[0] * sx, pt[1] * sy)));
      g.stroke();
    }
  }
  for (const o of map.obstacles) {
    g.fillStyle = o.kind === "house" || o.kind === "ruin" || o.kind === "sandstone" ? "#e8dcc0"
      : o.kind === "hedge" || o.kind === "stonewall" ? "#9a9a92"
      : o.kind === "dune" ? "rgba(242,216,164,0.8)"
      : o.kind === "rock" ? "#96754e"
      : o.kind === "fueltank" ? "#c45a34"
      : o.kind === "crater" || o.kind === "trench" ? "rgba(90,70,48,0.85)"
      : o.kind === "wreck" ? "#3a3a36"
      : o.kind === "warehouse" ? "#a89a84"
      : o.kind === "tower" ? "#8a6a44"
      : o.kind === "bunker" ? "#9c9c92" : "rgba(120,104,76,0.9)";
    g.fillStyle = "rgba(40,34,22,0.35)"; /* drop shadow */
    g.fillRect(o.x * sx + 1.2, o.y * sy + 1.4, Math.max(1.6, o.w * sx), Math.max(1.6, o.h * sy));
    g.fillStyle = o.kind === "house" || o.kind === "ruin" || o.kind === "sandstone" ? "#e8dcc0"
      : o.kind === "hedge" || o.kind === "stonewall" ? "#9a9a92"
      : o.kind === "dune" ? "rgba(242,216,164,0.8)"
      : o.kind === "rock" ? "#96754e"
      : o.kind === "fueltank" ? "#c45a34"
      : o.kind === "crater" || o.kind === "trench" ? "rgba(90,70,48,0.85)"
      : o.kind === "wreck" ? "#3a3a36"
      : o.kind === "warehouse" ? "#a89a84"
      : o.kind === "tower" ? "#8a6a44"
      : o.kind === "bunker" ? "#9c9c92" : "rgba(120,104,76,0.9)";
    g.fillRect(o.x * sx, o.y * sy, Math.max(1.6, o.w * sx), Math.max(1.6, o.h * sy));
    if (o.kind === "house" || o.kind === "sandstone" || o.kind === "warehouse") {
      g.fillStyle = o.kind === "house" ? "rgba(150,80,60,0.9)" : "rgba(196,164,116,0.9)";
      g.fillRect(o.x * sx, o.y * sy, Math.max(1.6, o.w * sx), Math.max(1.2, o.h * sy * 0.42));
    }
  }
  g.fillStyle = desert ? "rgba(62,110,52,0.95)" : "rgba(44,58,32,0.9)";
  for (const t of map.trees) { g.beginPath(); g.arc(t.x * sx, t.y * sy, 1.9, 0, Math.PI * 2); g.fill(); }
  { /* central death crater */
    const cx = CRATER.x * sx, cy = CRATER.y * sy;
    g.fillStyle = desert ? "#8a6a42" : "#5d5240";
    g.beginPath(); g.arc(cx, cy, CRATER.r * sx, 0, Math.PI * 2); g.fill();
    g.fillStyle = desert ? "#5e4630" : "#3c3428";
    g.beginPath(); g.arc(cx, cy, CRATER.killR * sx, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#191410";
    g.beginPath(); g.arc(cx, cy, CRATER.killR * 0.62 * sx, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "rgba(255,180,90,0.95)"; g.lineWidth = 1.6; g.setLineDash([4, 3]);
    g.beginPath(); g.arc(cx, cy, CRATER.r * sx, 0, Math.PI * 2); g.stroke();
    g.setLineDash([]);
    g.fillStyle = "#ffd9a8"; g.font = "800 11px system-ui, sans-serif"; g.textAlign = "center";
    g.fillText("☠", cx, cy + 4);
  }
  for (const z of map.zones) {
    g.strokeStyle = "rgba(255,250,230,0.95)"; g.lineWidth = 1.6;
    g.beginPath(); g.arc(z.x * sx, z.y * sy, z.r * sx, 0, Math.PI * 2); g.stroke();
    g.fillStyle = "#fff"; g.font = "800 11px system-ui, sans-serif"; g.textAlign = "center";
    g.fillText(z.id, z.x * sx, z.y * sy + 4);
  }
  if (desert) {
    g.fillStyle = "rgba(90,64,38,0.95)"; g.font = "800 8px system-ui, sans-serif"; g.textAlign = "center";
    for (const zl of map.zoneLabels) g.fillText(zl.id + " " + zl.name.toUpperCase(), zl.x * sx, zl.y * sy);
  }
  for (const team of ["blue", "red"]) {
    g.fillStyle = TEAM_COLORS[team];
    for (const sp of map.spawns[team]) {
      g.beginPath(); g.arc(sp[0] * sx, sp[1] * sy, 3.4, 0, Math.PI * 2); g.fill();
      g.strokeStyle = "rgba(255,255,255,0.85)"; g.lineWidth = 1; g.stroke();
    }
  }
}
function mapCardsHtml(selectedId, attr, disabled) {
  return Object.values(MAPS).map((m) =>
    '<button type="button" class="mapcard" ' + attr + '="' + m.id + '" aria-pressed="' +
    (selectedId === m.id) + '"' + (disabled ? " disabled" : "") + '>' +
    '<canvas width="360" height="240" data-mappreview="' + m.id + '"></canvas>' +
    '<div class="mapname">' + m.icon + " " + m.name + '</div>' +
    '<div class="maptag">' + m.tagline + "</div></button>").join("");
}
function paintMapPreviews(scope) {
  (scope || document).querySelectorAll("[data-mappreview]").forEach((c) => {
    if (c.dataset.painted === c.dataset.mappreview) return;
    c.dataset.painted = c.dataset.mappreview;
    drawMapPreview(c, mapById(c.dataset.mappreview));
  });
}
function renderLobby() {
  $("modeGrid").innerHTML = MODES.map((m) =>
    '<button type="button" class="mode" data-mode="' + m.id + '" aria-pressed="' + (settings.mode === m.id) + '">' +
    '<span class="micon">' + ({classic:"🎯",lts:"⭕",domination:"🚩",heist:"💰",survival:"🌊",boss:"☠",convoy:"🚚",base:"🏰"}[m.id] || "⚔") + '</span>' +
    '<div class="mname">' + m.name + '</div><div class="mtag">' + m.tagline + "</div></button>").join("");
  $("mapGrid").innerHTML = mapCardsHtml(settings.mapId, "data-map", false);
  paintMapPreviews($("mapGrid"));
  const m = modeById(settings.mode);
  const selMap = mapById(settings.mapId);
  $("modeObjective").innerHTML = "<strong>" + selMap.icon + " " + selMap.name + ".</strong> " + selMap.desc +
    "<br><strong>" + m.name + ".</strong> " + m.objective + " <strong>" + m.victory + "</strong>";
  document.querySelectorAll("#diffSeg button").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.diff === settings.difficulty)));
  document.querySelectorAll("#teamSeg button").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.team === settings.team)));
  $("tankGrid").innerHTML = TANKS.map((t) =>
    '<button type="button" class="tank" data-tank="' + t.id + '" aria-pressed="' + (settings.tankId === t.id) + '">' +
    '<canvas width="150" height="74" data-preview="' + t.id + '"></canvas>' +
    '<div class="tname">' + t.name + '</div><div class="tnat">' + t.nation + " · " + t.gun + "</div>" +
    '<div class="tblurb">' + t.blurb + "</div>" +
    statBar("Armour", t.hp / 900, t.hp + " HP") +
    statBar("Gun", t.damage / 170, t.damage + " dmg") +
    statBar("Speed", t.speed / 230, Math.round(t.speed / 4) + " km/h") +
    "</button>").join("");
  document.querySelectorAll("[data-preview]").forEach((c) =>
    drawTankPreview(c, tankById(c.dataset.preview), settings.team));
  $("callsign").value = settings.callsign;
  for (const id of ["camAngle", "camAngle2"]) $(id).value = settings.viewAngle;
  $("camAngleVal").textContent = settings.viewAngle + "°";
  $("camAngleVal2").textContent = settings.viewAngle + "°";
  for (const id of ["tglAim", "tglAim2"]) $(id).setAttribute("aria-pressed", String(settings.aimAssist));
  for (const id of ["tglVib", "tglVib2"]) $(id).setAttribute("aria-pressed", String(settings.vibration));
  for (const id of ["tglSound", "tglSound2"]) $(id).setAttribute("aria-pressed", String(settings.sound));
  $("btnCalibrate").textContent = padMapping ? "Recalibrate controller" : "Calibrate controller";
  $("btnCalReset").classList.toggle("hidden", !padMapping);
  const selTank = tankById(settings.tankId);
  drawTankPreview($("homeTankCanvas"), selTank, settings.team, 3.1);
  $("homeTankName").textContent = selTank.name + " · " + selTank.nation;
  $("homeTankStats").innerHTML =
    statBar("Armour", selTank.hp / 900, selTank.hp + " HP") +
    statBar("Gun", selTank.damage / 170, selTank.damage + " dmg") +
    statBar("Speed", selTank.speed / 230, Math.round(selTank.speed / 4) + " km/h");
  $("playTankName").textContent = selTank.name;
  $("mpTankName").textContent = selTank.name;
  renderProfile();
  mpRenderRoom();
}
function renderProfile() {
  const lv = levelOf(profile.xp);
  if ($("homeLevel")) {
    $("homeLevel").textContent = "Lv " + lv.level;
    $("homeXpLabel").textContent = lv.into + " / " + lv.need + " XP" +
      (profile.points > 0 ? " · " + profile.points + " upgrade pt" + (profile.points > 1 ? "s" : "") : "");
    $("homeXpFill").style.width = Math.round((lv.into / lv.need) * 100) + "%";
  }
  const upgRow = (key, label, desc) => {
    const n = profile.upgrades[key];
    return '<div class="upg"><div><strong>' + label + '</strong> <span class="pips">' +
      "●".repeat(n) + "○".repeat(Math.max(0, 5 - n)) + '</span><div class="hint">' + desc + "</div></div>" +
      '<button type="button" class="btn" data-upgrade="' + key + '"' +
      (profile.points <= 0 || n >= 5 ? " disabled" : "") + ">Upgrade</button></div>";
  };
  const runs = profile.survivalRuns.slice().sort((a, b) => b.wave - a.wave).slice(0, 5);
  $("profileCard").innerHTML =
    "<h2>⭐ Commander profile</h2>" +
    '<p class="hint" style="font-size:14px">Level <strong style="color:#fff">' + lv.level + "</strong> · " +
    lv.into + " / " + lv.need + " XP to level " + (lv.level + 1) +
    (profile.points > 0 ? ' · <strong style="color:#ffb45a">' + profile.points + " upgrade point" + (profile.points > 1 ? "s" : "") + " to spend</strong>" : "") + "</p>" +
    '<div class="xpbar"><i style="width:' + Math.round((lv.into / lv.need) * 100) + '%"></i></div>' +
    '<p class="hint">' + profile.totalKills + " lifetime knockouts · " + profile.wins + " wins · best survival wave " + (profile.bestWave || "—") + "</p>" +
    '<div class="objective"><strong>Daily challenge:</strong> knock out ' + DAILY_TARGET + " tanks today — " +
    Math.min(profile.daily.kills, DAILY_TARGET) + "/" + DAILY_TARGET +
    (profile.daily.done ? " ✓ done (+" + DAILY_REWARD + " XP)" : " (reward +" + DAILY_REWARD + " XP)") + "</div>" +
    "<h3>Upgrades</h3>" +
    upgRow("weapon", "Weapon", "+4% shell damage per level") +
    upgRow("armor", "Armour", "−4% damage taken per level") +
    upgRow("engine", "Engine", "+4% drive speed per level") +
    "<h3>Tank skin</h3>" +
    '<div class="skins">' + SKINS.map((s) => {
      const locked = lv.level < s.level;
      return '<button type="button" class="skin" data-skin="' + s.id + '" aria-pressed="' + (profile.skin === s.id) + '"' +
        (locked ? " disabled" : "") + ">" + s.name + (locked ? " · Lv " + s.level : "") + "</button>";
    }).join("") + "</div>" +
    "<h3>Achievements</h3>" +
    '<div class="ach">' + ACHIEVEMENTS.map((a) => {
      const done = profile.achievements.includes(a.id);
      return '<div class="' + (done ? "done" : "todo") + '">' + (done ? "🏅" : "☆") + " <strong>" + a.name + "</strong><br><span class=\"hint\">" + a.desc + "</span></div>";
    }).join("") + "</div>" +
    (runs.length ? "<h3>Survival records</h3>" + runs.map((r, i) =>
      '<div class="row" style="justify-content:space-between; font-size:14px"><span>#' + (i + 1) + " Wave " + r.wave + '</span><span class="hint">' + r.at + "</span></div>").join("") : "");
}

/* ---------- standalone download (this very file) ---------- */
async function downloadStandalone() {
  try {
    const clone = document.documentElement.cloneNode(true);
    const inline = async (el, attr, tag) => {
      const href = el.getAttribute(attr);
      if (!href || href.startsWith("data:")) return;
      const text = await (await fetch(href)).text();
      const repl = document.createElement(tag);
      repl.textContent = text;
      el.replaceWith(repl);
    };
    for (const el of clone.querySelectorAll('link[rel="stylesheet"][href]')) await inline(el, "href", "style");
    for (const el of clone.querySelectorAll("script[src]")) await inline(el, "src", "script");
    const html = "<!doctype html>\n" + clone.outerHTML;
    const blob = new Blob([html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "normandy-tank-battle-controller.html";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (e) { /* download unsupported in this frame */ }
}

/* ---------- controller panel ---------- */
let padSnap = null;          // latest snapshot (for panel + calibration)
let padInput = null;         // latest parsed input
let activePad = null;        // latest raw Gamepad object (for rumble)
let panelTimer = 0;
function updatePadPanel(now) {
  if (now - panelTimer < 90) return;
  panelTimer = now;
  const diag = collectPadDiagnostics();
  const snap = padSnap;
  const blocked = diag.policy === "blocked" || !!diag.error;
  $("embedBanner").classList.toggle("hidden", !(blocked && !snap));
  const dot = $("padDot");
  dot.className = "dot" + (snap ? " on" : blocked ? " blocked" : "");
  $("padPillText").textContent = snap
    ? "🎮 " + snap.id.slice(0, 44)
    : blocked ? "Controller blocked by embedding — download file ↓"
    : "No controller yet — press any button";
  if (snap) {
    $("padStatus").innerHTML = '<span class="ok">✓ Controller detected:</span> ' + escapeHtml(snap.id);
    const layout = padMapping ? "custom calibrated mapping"
      : snap.mapping === "standard" ? "standard mapping (X-Input)"
      : "non-standard mapping (D-Input fallback layout)";
    $("padSub").textContent = layout + " · vibration: " +
      (snap.actuatorType ? snap.actuatorType : snap.hapticActuators ? "legacy pulse" : "not exposed by browser") +
      (snap.mapping !== "standard" && !padMapping
        ? ". If a stick/button doesn't respond, run Calibrate controller below — or switch the pad to X-Input for standard mapping + vibration."
        : ".");
  } else {
    $("padStatus").innerHTML = '<span class="no">✕ No controller detected</span>';
    $("padSub").textContent = "Plug in by USB (or pair Bluetooth), click the orange button, then press A. Browsers only reveal a controller to a focused page after a button press.";
  }
  const inp = padInput;
  const setNub = (id, x, y) => {
    const el = $(id);
    el.style.transform = "translate(calc(-50% + " + Math.round(x * 24) + "px), calc(-50% + " + Math.round(y * 24) + "px))";
    el.className = "nub" + (Math.hypot(x, y) > 0.18 ? " hot" : "");
  };
  setNub("nubL", inp ? inp.driveX : 0, inp ? inp.driveY : 0);
  setNub("nubR", inp ? inp.aimX : 0, inp ? inp.aimY : 0);
  $("padParsed").innerHTML = inp
    ? "drive " + fmt2(inp.driveX) + ", " + fmt2(inp.driveY) + "<br>aim " + fmt2(inp.aimX) + ", " + fmt2(inp.aimY) +
      "<br>fire " + (inp.fire ? "<strong style='color:#ffb45a'>FIRE</strong>" : "—") +
      " · boost " + (inp.boost ? "on" : "—") +
      "<br>d-pad " + (inp.dpad.up ? "↑" : "") + (inp.dpad.down ? "↓" : "") + (inp.dpad.left ? "←" : "") + (inp.dpad.right ? "→" : "") || "d-pad —"
    : "—";
  if (snap) {
    $("padBtns").innerHTML = snap.buttons.map((b, i) => {
      const name = PAD_BUTTON_NAMES[i] || ("Button " + i);
      return '<span class="' + (b.pressed || b.value > 0.05 ? "on" : "") + '">' + name +
        (b.value > 0.05 && b.value < 0.98 ? " " + Math.round(b.value * 100) + "%" : "") + "</span>";
    }).join("");
    $("padAxes").textContent = "mapping: " + (snap.mapping || "(empty = non-standard / D-Input)") +
      " · axes: " + snap.axes.length + " · buttons: " + snap.buttons.length +
      " · raw axes [" + snap.axes.map((a) => a.toFixed(2)).join(", ") + "]";
  } else {
    $("padBtns").innerHTML = "";
    $("padAxes").textContent = "";
  }
  $("padDiag").textContent =
    "secure context: " + yn(diag.secureContext) + " · page focused: " + yn(diag.hasFocus) +
    " · embedded (iframe/app): " + yn(diag.embedded) + "\n" +
    "gamepad permissions-policy: " + diag.policy + "\n" +
    "navigator.getGamepads(): " + (diag.apiAvailable
      ? "array length " + diag.rawLength + " · " + diag.rawPads + " pad(s) · " + diag.rawNulls + " null/empty" +
        (diag.error ? " · error: " + diag.error : "")
      : "not available in this browser") + "\n" +
    "last controller event: " + (diag.lastEvent || "none seen yet");
  $("padVerdict").textContent = diag.verdict;
}
const yn = (b) => (b ? "yes" : "no");
const fmt2 = (v) => (v >= 0 ? "+" : "") + v.toFixed(2);
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}

/* ---------- calibration ---------- */
const CAL_STEPS = [
  { kind:"axis", key:"driveY", prompt:"Push the LEFT stick UP and hold it" },
  { kind:"axis", key:"driveX", prompt:"Push the LEFT stick LEFT and hold it" },
  { kind:"axis", key:"aimX", prompt:"Push the RIGHT stick LEFT and hold it" },
  { kind:"button", key:"fire", prompt:"Press your FIRE button (RT / R2 or A)" },
  { kind:"button", key:"ammo", prompt:"Press your AMMO button (Y)" },
  { kind:"button", key:"mine", prompt:"Press your MINE button (B)" },
  { kind:"button", key:"pause", prompt:"Press your PAUSE button (Start)" },
];
const cal = { step: null, phase: "neutral", draft: {}, baseline: null };
function calStart() {
  if (!padSnap) { $("calMsg").textContent = "No controller detected yet — connect it and press any button first, then calibrate."; $("calMsg").className = "msg bad"; return; }
  cal.draft = {}; cal.baseline = null; cal.step = 0; cal.phase = "neutral";
  $("calMsg").textContent = "";
  $("btnCalCancel").classList.remove("hidden");
  calShow();
}
function calShow() {
  const el = $("calPrompt");
  if (cal.step === null) { el.classList.add("hidden"); return; }
  el.classList.remove("hidden");
  el.textContent = "Calibrating — step " + (cal.step + 1) + " of " + CAL_STEPS.length + ": " +
    (cal.phase === "neutral" ? "release all sticks and buttons…" : CAL_STEPS[cal.step].prompt);
}
function calCancel() {
  cal.step = null; cal.baseline = null;
  $("btnCalCancel").classList.add("hidden");
  calShow();
  $("calMsg").textContent = "Calibration cancelled — previous mapping kept.";
  $("calMsg").className = "msg";
}
function calFinish() {
  const d = cal.draft;
  const axisOf = (k, fb) => (typeof d[k] === "object" && d[k] ? d[k] : { axis: fb, sign: 1 });
  const btnOf = (k, fb) => (typeof d[k] === "number" ? d[k] : fb);
  const driveY = axisOf("driveY", 1), driveX = axisOf("driveX", 0), aimX = axisOf("aimX", 2);
  const axesCount = padSnap ? padSnap.axes.length : 4;
  padMapping = {
    driveXAxis: driveX.axis, driveXSign: driveX.sign,
    driveYAxis: driveY.axis, driveYSign: driveY.sign,
    aimXAxis: aimX.axis, aimXSign: aimX.sign,
    aimYAxis: aimX.axis + 1 < axesCount ? aimX.axis + 1 : Math.max(0, aimX.axis - 1),
    aimYSign: 1,
    fireButtons: [btnOf("fire", PAD.rt)],
    ammoButton: btnOf("ammo", PAD.y), mineButton: btnOf("mine", PAD.b),
    repairButton: PAD.x, pauseButton: btnOf("pause", PAD.start),
  };
  savePadMapping(padMapping);
  cal.step = null; cal.baseline = null;
  $("btnCalCancel").classList.add("hidden");
  calShow();
  $("calMsg").textContent = "Calibration saved — this mapping will be used for your controller from now on. Try the sticks/buttons in the readout, then play.";
  $("calMsg").className = "msg good";
  renderLobby();
}
function calTick() {
  if (cal.step === null || !padSnap) return;
  const step = CAL_STEPS[cal.step];
  if (cal.phase === "neutral") {
    const buttonsClear = padSnap.buttons.every((b) => !b.pressed && b.value <= 0.5);
    const sticksClear = padSnap.axes.every((v) => Math.abs(v) < 0.35 || Math.abs(v) > 0.95);
    if (buttonsClear && sticksClear) {
      cal.baseline = { axes: padSnap.axes.slice(), buttons: padSnap.buttons.map((b) => ({ pressed: b.pressed, value: b.value })) };
      cal.phase = "input"; calShow();
    }
    return;
  }
  if (!cal.baseline) { cal.phase = "neutral"; calShow(); return; }
  let hit = false;
  if (step.kind === "axis") {
    const r = detectAxisResponse(cal.baseline.axes, padSnap.axes);
    if (r) { cal.draft[step.key] = { axis: r.axis, sign: r.sign }; hit = true; }
  } else {
    const r = detectButtonResponse(cal.baseline.buttons, padSnap.buttons);
    if (r !== null) { cal.draft[step.key] = r; hit = true; }
  }
  if (hit) {
    if (cal.step + 1 >= CAL_STEPS.length) calFinish();
    else { cal.step++; cal.phase = "neutral"; cal.baseline = null; calShow(); }
  }
}

/* ---------- controller menu navigation ---------- */
const menuNav = { els: [], idx: -1, prev: null, repeatAt: 0 };
function navScope() {
  if (G.screen === "battle") {
    if ($("endOverlay").classList.contains("on")) return $("endOverlay");
    if ($("scoresOverlay").classList.contains("on")) return $("scoresOverlay");
    if ($("pauseOverlay").classList.contains("on")) return $("pauseOverlay");
    return null;
  }
  return $("lobby");
}
function navRefresh() {
  const scope = navScope();
  if (!scope) { menuNav.els = []; return; }
  menuNav.els = Array.from(scope.querySelectorAll("button:not(:disabled), input[type='text'], input[type='range']"))
    .filter((el) => el.offsetParent !== null && !el.classList.contains("hidden"));
  if (menuNav.idx >= menuNav.els.length) menuNav.idx = menuNav.els.length - 1;
}
function navHighlight() {
  document.querySelectorAll(".pad-focus").forEach((el) => el.classList.remove("pad-focus"));
  const el = menuNav.els[menuNav.idx];
  if (el) {
    el.classList.add("pad-focus");
    try { el.scrollIntoView({ block: "nearest", behavior: REDUCED_MOTION ? "auto" : "smooth" }); } catch (e) { /* ignore */ }
  }
}
function navMove(dir, now) {
  navRefresh();
  if (!menuNav.els.length) return;
  if (menuNav.idx < 0) {
    const pref = { home: "btnGoPlay", play: "btnStart", mp: MP.active ? "mpStart" : "mpCreate",
      garage: null, settings: null }[currentScreen];
    let start = pref ? menuNav.els.indexOf($(pref)) : -1;
    if (start < 0 && currentScreen === "mp") start = menuNav.els.indexOf($("mpJoin"));
    menuNav.idx = start >= 0 ? start : 0;
  } else {
    menuNav.idx = (menuNav.idx + dir + menuNav.els.length) % menuNav.els.length;
  }
  menuNav.repeatAt = now + 260;
  navHighlight();
}
function menuNavTick(now) {
  if (!padInput || cal.step !== null) { menuNav.prev = null; return; }
  const scope = navScope();
  if (!scope) { menuNav.prev = null; return; }
  const inp = padInput, prev = menuNav.prev;
  menuNav.prev = { actions: inp.actions, dpad: inp.dpad, driveX: inp.driveX, driveY: inp.driveY };
  if (!prev) return;
  const edge = (k) => inp.actions[k] && !prev.actions[k];
  const dEdge = (k) => inp.dpad[k] && !prev.dpad[k];
  const stickY = (inp.driveY > 0.55 && prev.driveY <= 0.55) ? 1 : (inp.driveY < -0.55 && prev.driveY >= -0.55) ? -1 : 0;
  const stickX = (inp.driveX > 0.55 && prev.driveX <= 0.55) ? 1 : (inp.driveX < -0.55 && prev.driveX >= -0.55) ? -1 : 0;
  const heldY = inp.driveY > 0.55 ? 1 : inp.driveY < -0.55 ? -1 : 0;
  if (dEdge("down") || dEdge("right") || stickY > 0 || stickX > 0) navMove(1, now);
  else if (dEdge("up") || dEdge("left") || stickY < 0 || stickX < 0) navMove(-1, now);
  else if (heldY && now > menuNav.repeatAt) navMove(heldY, now);
  if (edge("confirm") || (inp.pressed[PAD.a] && !prev.actions.confirm)) {
    navRefresh();
    const el = menuNav.els[menuNav.idx];
    if (el) {
      if (el.tagName === "INPUT") { try { el.focus(); } catch (e) { /* ignore */ } }
      else el.click();
    } else if (G.screen === "lobby" && currentScreen === "play") {
      startBattle();
    }
  }
  if (edge("back")) {
    if (G.screen === "lobby" && currentScreen !== "home") showScreen("home");
    else if (G.screen === "battle" && $("scoresOverlay").classList.contains("on")) toggleScores(false);
    else if (G.screen === "battle" && G.endState) { if (MP.active) mpEndLobby(); else quitToLobby(); }
    else if (G.screen === "battle" && G.paused) setPaused(false);
    else if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }
}
