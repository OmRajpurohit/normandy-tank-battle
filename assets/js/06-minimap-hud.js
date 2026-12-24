/* ===== FILE: assets/js/06-minimap-hud.js ===== */
/* ---------- minimap + HUD ---------- */
function drawMinimap(now) {
  const c = $("minimap"), g = c.getContext("2d");
  const W = c.width, H = c.height;
  const sx = W / WORLD.w, sy = H / WORLD.h;
  const DESERT = CURMAP.id === "desert";
  if (DESERT) {
    g.fillStyle = "#dcb87e"; g.fillRect(0, 0, W, H);
    const sandTints = ["#e3c189", "#d4ae72", "#e8c992", "#d9b47e"];
    for (let gy = 0; gy < WORLD.h; gy += 190) {
      for (let gx = 0; gx < WORLD.w; gx += 260) {
        g.fillStyle = (gy < 620 && gx > 650 && gx < 1750)
          ? "#c2a071" : sandTints[Math.abs((gx * 7 + gy * 13) >> 4) % sandTints.length];
        g.fillRect(gx * sx, gy * sy, 260 * sx, 190 * sy);
      }
    }
    /* oasis ponds */
    g.fillStyle = "#3d7d8c";
    for (const pond of [[150,1180,72,44]]) {
      g.beginPath(); g.ellipse(pond[0] * sx, pond[1] * sy, pond[2] * sx, pond[3] * sy, 0, 0, Math.PI * 2); g.fill();
    }
  } else {
    g.fillStyle = "#6a6e4e"; g.fillRect(0, 0, W, H);
    const fieldTints = ["#767a54", "#7e8058", "#6a6e4e", "#86825e"];
    for (let gy = 338, row = 0; gy < WORLD.h; gy += 190, row++) {
      for (let gx = 0, colI = 0; gx < WORLD.w; gx += 260, colI++) {
        g.fillStyle = fieldTints[Math.abs((gx * 7 + gy * 13) >> 4) % fieldTints.length];
        g.fillRect(gx * sx, gy * sy, 260 * sx, 190 * sy);
      }
    }
    g.fillStyle = "#35637e"; g.fillRect(0, 0, W, 188 * sy);
    g.fillStyle = "#4d8aa4"; g.fillRect(0, 140 * sy, W, 48 * sy);
    g.fillStyle = "#c9b184"; g.fillRect(0, 188 * sy, W, 150 * sy);
    g.fillStyle = "rgba(248,252,250,0.85)";
    g.fillRect(0, (186 + Math.sin(now / 850) * 5) * sy, W, 1.6);
  }
  g.fillStyle = DESERT ? "rgba(86,102,64,0.95)" : "rgba(70,82,54,0.9)";
  for (const t of TREES) { g.beginPath(); g.arc(t.x * sx, t.y * sy, 2.1, 0, Math.PI * 2); g.fill(); }
  g.lineCap = "round";
  for (const pass of [0, 1]) {
    g.strokeStyle = pass === 0
      ? (DESERT ? "rgba(128,96,60,0.85)" : "rgba(96,84,58,0.85)")
      : (DESERT ? "rgba(226,198,150,0.9)" : "rgba(220,205,160,0.8)");
    g.lineWidth = pass === 0 ? 3.4 : 2.1;
    for (const road of ROADS) {
      g.beginPath();
      road.pts.forEach((pt, i) => (i === 0 ? g.moveTo(pt[0] * sx, pt[1] * sy) : g.lineTo(pt[0] * sx, pt[1] * sy)));
      g.stroke();
    }
  }
  OBSTACLES.forEach((o, oi) => {
    if (G.destroyedObstacles.has(oi)) return;
    g.fillStyle = o.kind === "house" || o.kind === "ruin" || o.kind === "sandstone" ? "#c9b896"
      : o.kind === "hedge" || o.kind === "stonewall" ? "#9a9a92"
      : o.kind === "crater" || o.kind === "trench" ? (DESERT ? "rgba(122,92,60,0.9)" : "rgba(58,48,32,0.85)")
      : o.kind === "dune" ? "rgba(242,216,164,0.75)"
      : o.kind === "rock" ? "#96754e"
      : o.kind === "fueltank" ? "#c45a34"
      : o.kind === "pipeline" ? "#7d7264"
      : o.kind === "warehouse" ? "#a89a84"
      : o.kind === "tower" ? "#8a6a44"
      : o.kind === "haystack" ? "#c9a84c"
      : o.kind === "sandbag" ? "#a08c5e"
      : o.kind === "wreck" ? "#3a3a36"
      : o.kind === "hill" ? (DESERT ? "#e8c992" : "#8a8a62") : o.kind === "embankment" ? "#8a7a52" : o.kind === "barrier" ? "#b9b9ae" : o.kind === "hedgehog" || o.kind === "teeth" ? "#6e6e66" : o.kind === "bunker" ? (DESERT ? "#bda37c" : "#8b8b81") : "#9c9c92";
    g.fillStyle = "rgba(40,34,22,0.3)";
    g.fillRect(o.x * sx + 1, o.y * sy + 1.2, Math.max(2, o.w * sx), Math.max(2, o.h * sy));
    g.fillStyle = o.kind === "house" || o.kind === "ruin" || o.kind === "sandstone" ? "#c9b896"
      : o.kind === "hedge" || o.kind === "stonewall" ? "#9a9a92"
      : o.kind === "crater" || o.kind === "trench" ? (DESERT ? "rgba(122,92,60,0.9)" : "rgba(58,48,32,0.85)")
      : o.kind === "dune" ? "rgba(242,216,164,0.75)"
      : o.kind === "rock" ? "#96754e"
      : o.kind === "fueltank" ? "#c45a34"
      : o.kind === "pipeline" ? "#7d7264"
      : o.kind === "warehouse" ? "#a89a84"
      : o.kind === "tower" ? "#8a6a44"
      : o.kind === "haystack" ? "#c9a84c"
      : o.kind === "sandbag" ? "#a08c5e"
      : o.kind === "wreck" ? "#3a3a36"
      : o.kind === "hill" ? (DESERT ? "#e8c992" : "#7d8f4e") : o.kind === "embankment" ? "#8a7a52" : o.kind === "barrier" ? "#b9b9ae" : o.kind === "hedgehog" || o.kind === "teeth" ? "#6e6e66" : o.kind === "bunker" ? (DESERT ? "#bda37c" : "#8b8b81") : "#9c9c92";
    g.fillRect(o.x * sx, o.y * sy, Math.max(2, o.w * sx), Math.max(2, o.h * sy));
    if (o.kind === "house") {
      g.fillStyle = "rgba(150,80,60,0.9)";
      g.fillRect(o.x * sx, o.y * sy, Math.max(2, o.w * sx), Math.max(1.2, o.h * sy * 0.42));
    }
  });
  /* central death crater: dark pit, rocky rim, skull marker */
  {
    const cx = CRATER.x * sx, cy = CRATER.y * sy;
    g.fillStyle = DESERT ? "#8a6a42" : "#5d5240";
    g.beginPath(); g.arc(cx, cy, CRATER.r * sx, 0, Math.PI * 2); g.fill();
    g.fillStyle = DESERT ? "#5e4630" : "#3c3428";
    g.beginPath(); g.arc(cx, cy, CRATER.killR * sx, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#191410";
    g.beginPath(); g.arc(cx, cy, CRATER.killR * 0.62 * sx, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "rgba(255,180,90,0.95)"; g.lineWidth = 1.8;
    g.setLineDash([4, 3]);
    g.beginPath(); g.arc(cx, cy, CRATER.r * sx, 0, Math.PI * 2); g.stroke();
    g.setLineDash([]);
    g.fillStyle = "#ffd9a8"; g.font = "800 10px system-ui, sans-serif"; g.textAlign = "center";
    g.fillText("☠", cx, cy + 3.5);
  }
  for (const sc of G.scorch) {
    g.fillStyle = "rgba(30,26,20,0.55)";
    g.beginPath(); g.arc(sc.x * sx, sc.y * sy, Math.max(1.6, sc.r * sx), 0, Math.PI * 2); g.fill();
  }
  ZONES.forEach((z, i) => {
    const st = G.zoneState[i];
    g.strokeStyle = st && st.owner ? TEAM_COLORS[st.owner] : "rgba(242,234,210,0.9)";
    g.lineWidth = 1.8;
    g.beginPath(); g.arc(z.x * sx, z.y * sy, z.r * sx, 0, Math.PI * 2); g.stroke();
    g.fillStyle = "#fff"; g.font = "700 10px system-ui, sans-serif"; g.textAlign = "center";
    g.fillText(z.id, z.x * sx, z.y * sy + 3);
  });
  if (DESERT) {
    for (const zl of CURMAP.zoneLabels) {
      g.fillStyle = "rgba(90,64,38,0.92)";
      g.font = "800 8px system-ui, sans-serif"; g.textAlign = "center";
      g.fillText(zl.id + " · " + zl.name.toUpperCase(), zl.x * sx, zl.y * sy);
    }
  }
  if (G.mode === "lts") {
    g.strokeStyle = "rgba(255,90,60,0.95)"; g.lineWidth = 2.2;
    g.beginPath(); g.arc(G.shrink.cx * sx, G.shrink.cy * sy, G.shrink.r * sx, 0, Math.PI * 2); g.stroke();
  }
  if (G.mode === "heist") {
    for (const t of ["blue", "red"]) {
      const ex = extractFor(t);
      g.fillStyle = TEAM_COLORS[t];
      g.beginPath(); g.arc(ex.x * sx, ex.y * sy, 6, 0, Math.PI * 2); g.fill();
      g.fillStyle = "#ffd76a"; g.font = "800 9px system-ui, sans-serif";
      g.fillText("💰", ex.x * sx, ex.y * sy - 8);
    }
    for (const cr of G.crates) {
      if (cr.state === "carried") continue;
      g.fillStyle = "#ffd76a";
      g.fillRect(cr.x * sx - 3, cr.y * sy - 3, 6, 6);
    }
  }
  for (const st of G.structures) {
    if (st.kind === "fence" || st.hp <= 0) continue;
    g.fillStyle = TEAM_COLORS[st.team];
    g.fillRect(st.x * sx, st.y * sy, Math.max(3, st.w * sx), Math.max(3, st.h * sy));
  }
  for (const r of G.kitRespawns || []) {
    /* respawn ghost: hollow ring + countdown arc */
    const prog = clamp(1 - (r.at - now) / Math.max(1, r.at - (r.from || r.at - 14000)), 0, 1);
    g.strokeStyle = "rgba(127,224,110,0.55)"; g.lineWidth = 1.6;
    g.beginPath(); g.arc(r.x * sx, r.y * sy, 6, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = "#8fe063"; g.lineWidth = 2.2;
    g.beginPath(); g.arc(r.x * sx, r.y * sy, 6, -Math.PI / 2, -Math.PI / 2 + prog * Math.PI * 2); g.stroke();
  }
  for (const k of G.kits) {
    /* repair station: white-outlined green cross with pulse ring */
    const pulse = 0.5 + 0.5 * Math.sin(now / 380 + k.x);
    g.strokeStyle = "rgba(143,224,99," + (0.45 + 0.4 * pulse) + ")"; g.lineWidth = 1.8;
    g.beginPath(); g.arc(k.x * sx, k.y * sy, 7 + pulse * 2.4, 0, Math.PI * 2); g.stroke();
    g.fillStyle = "#ffffff";
    g.fillRect(k.x * sx - 4.6, k.y * sy - 1.9, 9.2, 3.8);
    g.fillRect(k.x * sx - 1.9, k.y * sy - 4.6, 3.8, 9.2);
    g.fillStyle = "#4da832";
    g.fillRect(k.x * sx - 3.8, k.y * sy - 1.3, 7.6, 2.6);
    g.fillRect(k.x * sx - 1.3, k.y * sy - 3.8, 2.6, 7.6);
  }
  /* landmines: friendly green dot+ring, spotted hostile red diamond */
  {
    const pp = G.player;
    for (const m of G.mines) {
      const friendly = mineFriendly(m);
      if (!friendly && (!pp || dist2(pp.x, pp.y, m.x, m.y) > MINE_SPOT_R)) continue;
      const mx = m.x * sx, my = m.y * sy;
      if (friendly) {
        g.strokeStyle = "rgba(143,224,99,0.9)"; g.lineWidth = 1.4;
        g.beginPath(); g.arc(mx, my, 3.6, 0, Math.PI * 2); g.stroke();
        g.fillStyle = "#8fe063";
        g.beginPath(); g.arc(mx, my, 1.9, 0, Math.PI * 2); g.fill();
      } else {
        const blink = Math.sin(now / 220) > -0.2;
        g.save(); g.translate(mx, my); g.rotate(Math.PI / 4);
        g.fillStyle = blink ? "#ff5040" : "#c2452e";
        g.fillRect(-3.4, -3.4, 6.8, 6.8);
        g.strokeStyle = "#fff"; g.lineWidth = 1.1; g.strokeRect(-3.4, -3.4, 6.8, 6.8);
        g.restore();
      }
    }
  }
  for (const sm of G.smokes) {
    if (sm.until <= now) continue;
    g.fillStyle = "rgba(205,208,202,0.55)";
    g.beginPath(); g.arc(sm.x * sx, sm.y * sy, smokeRadius(sm, now) * sx, 0, Math.PI * 2); g.fill();
  }
  for (const gr of G.grenades || []) {
    g.strokeStyle = "rgba(255,255,255,0.9)"; g.lineWidth = 1.4;
    g.beginPath(); g.arc(gr.tx * sx, gr.ty * sy, 4.5, 0, Math.PI * 2); g.stroke();
  }
  for (const d of G.supplyDrops) {
    g.fillStyle = "#ffb45a";
    g.beginPath(); g.arc(d.x * sx, d.y * sy, 4.5, 0, Math.PI * 2); g.fill();
  }
  for (const tr of G.trucks) {
    if (tr.hp <= 0) continue;
    g.fillStyle = tr.done ? "#7fbf3f" : "#ffd76a";
    g.fillRect(tr.x * sx - 3.5, tr.y * sy - 3.5, 7, 7);
  }
  const p = G.player;
  const radarFull = G.mode === "domination" && G.zoneState[2] && G.zoneState[2].owner === G.team;
  const radarDown = now < G.radarOutUntil ||
    (G.mode === "base" && G.structures.some((st) => st.kind === "radar" && st.team === G.team && st.hp <= 0));
  for (const b of G.bots) {
    if (b.hp <= 0) continue;
    const ally = mpAllyView(b);
    if (!ally) {
      const d0 = dist2(p.x, p.y, b.x, b.y);
      if (inSmoke(b.x, b.y) && d0 > 170) continue; /* smoke hides them */
    }
    if (!ally && !b.boss) {
      if (radarDown) continue;
      const d = dist2(p.x, p.y, b.x, b.y);
      if (b.hidden && d > 230) continue; /* hidden in cover: off the minimap */
      const spotRange = radarFull ? 4000 : G.weather === "sandstorm" ? 380 : G.weather === "fog" ? 480 : 820;
      if (d > spotRange && !lineOfSight(p.x, p.y, b.x, b.y, false)) continue;
    }
    g.fillStyle = b.boss ? "#ff5040" : (b.color || TEAM_COLORS[b.team]);
    g.beginPath(); g.arc(b.x * sx, b.y * sy, b.boss ? 6 : 4, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "rgba(255,255,255,0.75)"; g.lineWidth = 1.2; g.stroke();
  }
  if (p && !p.dead) {
    g.fillStyle = "rgba(255,244,205,0.16)";
    g.beginPath();
    g.moveTo(p.x * sx, p.y * sy);
    g.arc(p.x * sx, p.y * sy, 30, p.hull - 0.52, p.hull + 0.52);
    g.closePath(); g.fill();
    g.save();
    g.translate(p.x * sx, p.y * sy);
    g.rotate(p.hull);
    g.fillStyle = "#fff";
    g.beginPath(); g.moveTo(7, 0); g.lineTo(-5, -4.5); g.lineTo(-5, 4.5); g.closePath(); g.fill();
    g.restore();
  }
  /* event pings: expanding rings where tanks died */
  G.pings = G.pings.filter((pg) => now - pg.at < 2600);
  for (const pg of G.pings) {
    const t = (now - pg.at) / 2600;
    g.strokeStyle = pg.color; g.globalAlpha = 0.9 * (1 - t); g.lineWidth = 2;
    g.beginPath(); g.arc(pg.x * sx, pg.y * sy, 3 + t * 15, 0, Math.PI * 2); g.stroke();
    g.globalAlpha = 1;
    g.fillStyle = pg.color;
    g.beginPath(); g.arc(pg.x * sx, pg.y * sy, 2.2, 0, Math.PI * 2); g.fill();
  }
  /* reference-style coordinate grid */
  g.strokeStyle = "rgba(30,26,18,0.34)"; g.lineWidth = 1;
  g.beginPath();
  for (let i = 1; i < 10; i++) { g.moveTo(W * i / 10, 0); g.lineTo(W * i / 10, H); }
  for (let i = 1; i < 8; i++) { g.moveTo(0, H * i / 8); g.lineTo(W, H * i / 8); }
  g.stroke();
  g.fillStyle = "rgba(242,234,210,0.95)"; g.font = "800 9px system-ui, sans-serif"; g.textAlign = "center";
  for (let i = 0; i < 10; i++) g.fillText(String(i), W * (i + 0.5) / 10, 10);
  g.textAlign = "left";
  for (let i = 0; i < 8; i++) g.fillText("ABCDEFGH"[i], 3, H * (i + 0.5) / 8 + 3);
  g.textAlign = "center";
  g.fillStyle = "rgba(242,234,210,0.92)"; g.font = "800 10px system-ui, sans-serif";
  g.fillText("N", W - 10, 12);
  g.strokeStyle = "rgba(242,234,210,0.5)"; g.lineWidth = 1;
  g.strokeRect(0.5, 0.5, W - 1, H - 1);
  if (G.weather === "sandstorm") {
    g.fillStyle = "rgba(198,158,100,0.34)"; g.fillRect(0, 0, W, H);
    g.fillStyle = "rgba(120,84,44,0.95)"; g.font = "800 9px system-ui, sans-serif"; g.textAlign = "center";
    g.fillText("🏜 SANDSTORM", W / 2, H - 5);
  }
  if (radarDown) {
    g.fillStyle = "rgba(255,120,90,0.95)"; g.font = "700 10px system-ui, sans-serif"; g.textAlign = "center";
    g.fillText("RADAR DOWN", W / 2, 12);
  }
}
function localTactical(now) {
  const p = G.player;
  if (MP.active && MP.role === "guest" && MP.localCd) {
    const age = now - MP.localCd.at;
    return {
      smokeCd: Math.max(0, MP.localCd.smokeCdRemain - age),
      specialCd: Math.max(0, MP.localCd.specialCdRemain - age),
      trackCd: Math.max(0, MP.localCd.trackCdRemain - age),
      mineCd: Math.max(0, MP.localCd.mineCdRemain - age),
      trackArmed: !!(p && p.trackArmed),
      activeMines: MP.localCd.activeMines || 0,
    };
  }
  return {
    smokeCd: Math.max(0, (p.smokeCdUntil || 0) - now),
    specialCd: Math.max(0, (p.specialCdUntil || 0) - now),
    trackCd: Math.max(0, (p.trackCdUntil || 0) - now),
    mineCd: Math.max(0, (p.mineCdUntil || 0) - now),
    trackArmed: !!p.trackArmed,
    activeMines: activeMinesOf(MP.active ? MP.myId : "player"),
  };
}
function updateHud(force) {
  const now = performance.now();
  if (!force && now - G.hudTimer < 100) return;
  G.hudTimer = now;
  const p = G.player;
  if (!p) return;
  $("hudObjective").textContent = objectiveLine();
  const clockS = G.matchStartedAt ? Math.max(0, Math.floor((now - G.matchStartedAt) / 1000)) : 0;
  $("hudScore").textContent = scoreLine() + "  ·  ⏱ " +
    Math.floor(clockS / 60) + ":" + String(clockS % 60).padStart(2, "0");
  $("hudWeather").textContent = weatherLabel(G.weather) +
    (CURMAP.id === "desert" && !p.dead && terrainFactor(p.x, p.y) < 1 ? " · 🏜 sand — roads are faster" : "") +
    (MP.active
      ? " · 🌐 " + (MP.role === "host" ? "hosting" : "guest") + " " + MP.code +
        (MP.pingMs != null ? " · ping " + Math.round(MP.pingMs) + " ms" : "") +
        (MP.settings.teams ? " · squad " + G.squadCmd.toUpperCase() : "")
      : " · " + G.squadCmd.toUpperCase() + (G.playerCarrying ? " · 💰 carrying gold" : ""));
  $("hudFeed").innerHTML = G.feed
    .filter((f) => now - f.at < 7000)
    .map((f) => "<div>" + escapeHtml(f.text) + "</div>").join("");
  $("hudKillFeed").innerHTML = G.killFeed
    .filter((f) => now - f.at < 6500)
    .map((f) => '<div class="' + (f.kind || (f.mine ? "mine" : "")) + '">' + escapeHtml(f.text) + "</div>").join("");
  const medalEl = $("hudMedal");
  if (G.medal && now < G.medal.until) {
    medalEl.querySelector(".medal-title").textContent = "🏅 " + G.medal.title;
    medalEl.querySelector(".medal-sub").textContent = G.medal.sub;
    medalEl.classList.add("on");
  } else medalEl.classList.remove("on");
  $("hudStreak").textContent = G.killStreak >= 2 && now - G.lastKillAt < 9000
    ? "🔥 " + G.killStreak + " kill streak" : "";
  const banner = $("hudBanner");
  if (G.banner && now < G.banner.until) {
    banner.textContent = G.banner.text;
    banner.style.display = "block";
  } else banner.style.display = "none";
  const boss = G.bots.find((b) => b.boss);
  $("hudBoss").style.display = boss && boss.hp > 0 ? "block" : "none";
  if (boss) $("bossFill").style.width = Math.round(clamp(boss.hp / boss.maxHp, 0, 1) * 100) + "%";
  const frac = clamp(p.hp / p.maxHp, 0, 1);
  $("hpBar").classList.toggle("healing", !!p.healOver && !p.dead);
  $("hpFill").style.width = Math.round(frac * 100) + "%";
  $("hpFill").style.background = frac > 0.45 ? "linear-gradient(90deg,#5d8a2e,#7fbf3f)"
    : frac > 0.22 ? "linear-gradient(90deg,#c47a1e,#e8a33d)" : "linear-gradient(90deg,#a32e22,#d64541)";
  const shield = Math.max(0, (p.protectUntil - now) / 1000);
  $("hpText").textContent = p.dead ? (p.deathCause === "crater" ? "☠ CRATER — respawn " : "💥 Knocked out — respawn ") +
      Math.max(0, Math.min(99, p.respawnIn)).toFixed(1) + "s"
    : "Armor  " + Math.max(0, Math.round(p.hp)) + " / " + p.maxHp +
      (shield > 0 ? " · 🛡 shield " + shield.toFixed(1) + "s" : "") +
      " · kills " + G.matchKills;
  $("reloadFill").style.width = Math.round((1 - p.reload / RELOAD_SECONDS) * 100) + "%";
  const tac = localTactical(now);
  const ammoHtml = ["ap","he","smoke","special"].map((a, i) =>
    '<span class="ammoslot' + (a === "special" ? " specialslot" : "") +
    (G.ammoType === a ? " sel" : "") + (G.ammo[a] <= 0 ? " empty" : "") +
    '"><span class="akey">' + (i + 1) + " · " + (a === "special" ? "🟣 AP-X" : a.toUpperCase()) +
    '</span><span class="acount">' + G.ammo[a] + "</span>" +
    (a === "special" && tac.specialCd > 0
      ? '<span class="pips">' + (tac.specialCd / 1000).toFixed(0) + "s cd</span>" : "") +
    "</span>").join("");
  const minePips = "●".repeat(Math.min(5, Math.max(0, G.mineCount))) +
    "○".repeat(Math.max(0, 5 - G.mineCount));
  $("hudAmmo").innerHTML = ammoHtml +
    '<span class="ammoslot mineslot' + (G.mineCount <= 0 ? " empty" : "") +
    '"><span class="akey">F · 💣 MINE</span><span class="acount">' + G.mineCount +
    '</span><span class="pips">' + minePips + "</span></span>" +
    '<span class="ammoslot"><span class="akey">GUN</span><span class="acount" style="font-size:13px;color:' +
    (p.reload > 0 ? "#ffb45a" : "#b7dd8f") + '">' +
    (p.reload > 0 ? p.reload.toFixed(1) + "s" : "READY") + "</span></span>";
  const cdText = (ms) => ms > 0 ? (ms / 1000).toFixed(1) + "s" : "READY";
  $("hudTactical").innerHTML =
    '<span class="ammoslot' + (tac.smokeCd > 0 ? " cd" : "") + '"><span class="akey">G · 💨 SMOKE</span>' +
    '<span class="acount" style="font-size:13px">' + cdText(tac.smokeCd) + "</span></span>" +
    '<span class="ammoslot' + (tac.trackArmed ? " armed" : tac.trackCd > 0 ? " cd" : "") +
    '"><span class="akey">T · ⛓ TRACK</span><span class="acount" style="font-size:13px">' +
    (tac.trackArmed ? "ARMED" : cdText(tac.trackCd)) + "</span></span>" +
    '<span class="ammoslot' + (tac.mineCd > 0 ? " cd" : "") + '"><span class="akey">💣 PLANTED</span>' +
    '<span class="acount" style="font-size:13px">' + tac.activeMines + "/" + TAC.mineActive +
    (tac.mineCd > 0 ? " · " + (tac.mineCd / 1000).toFixed(1) + "s" : "") + "</span></span>" +
    '<span class="ammoslot' + (p.trackBroken ? " armed" : "") + '"><span class="akey">R · TRACKS</span>' +
    '<span class="acount" style="font-size:13px;color:' + (p.trackBroken ? "#ffb45a" : "#b7dd8f") + '">' +
    (p.repairing ? "REPAIR " + Math.round(clamp(p.repairT / TAC.repairSecs, 0, 1) * 100) + "%" :
      p.trackBroken ? "DESTROYED" : "OK") + "</span></span>";
  const tacStatus = $("tacticalStatus");
  let statusText = "";
  if (p.dead && p.deathCause === "crater" && p.respawnIn < 90)
    statusText = "☠ CRATER — respawning in " + Math.max(0, p.respawnIn).toFixed(1) + "s";
  else if (p.repairing)
    statusText = "🔧 REPAIRING TRACKS " + Math.round(clamp(p.repairT / TAC.repairSecs, 0, 1) * 100) +
      "% — stay still, a hit interrupts";
  else if (p.trackBroken && !p.dead)
    statusText = "⚠ TRACKS DESTROYED — press R / X / REPAIR (3.0s repair)";
  tacStatus.textContent = statusText;
  tacStatus.classList.toggle("on", !!statusText);
  $("repairBar").classList.toggle("on", !!p.repairing);
  $("repairFill").style.width = Math.round(clamp((p.repairT || 0) / TAC.repairSecs, 0, 1) * 100) + "%";
  const arrows = ["↑","↗","→","↘","↓","↙","←","↖"];
  const arrowTo = (x, y) => arrows[((Math.round(
    angleDiff(G.chaseAngle, Math.atan2(y - p.y, x - p.x)) / (Math.PI / 4)) % 8) + 8) % 8];
  /* hostile landmine proximity warning */
  const mineWarn = $("mineWarn");
  let nearestMine = null, nearestMineD = 275;
  if (!p.dead) {
    for (const m of G.mines) {
      if (mineFriendly(m)) continue;
      const d = dist2(p.x, p.y, m.x, m.y);
      if (d < nearestMineD) { nearestMineD = d; nearestMine = m; }
    }
  }
  if (nearestMine) {
    mineWarn.textContent = "⚠ LANDMINE " + arrowTo(nearestMine.x, nearestMine.y) + " " +
      Math.max(1, Math.round(nearestMineD / 10)) + " m";
    mineWarn.className = "on" + (nearestMineD < 145 ? " close" : "");
  } else mineWarn.className = "";
  const btnMine = $("btnMine");
  if (btnMine) btnMine.textContent = "MINE ×" + G.mineCount;
  const setBtn = (id, text, cls) => {
    const b = $(id);
    if (!b) return;
    b.textContent = text;
    b.classList.toggle("armed", cls === "armed");
    b.classList.toggle("cd", cls === "cd");
  };
  setBtn("btnSmoke", tac.smokeCd > 0 ? "SMOKE " + Math.ceil(tac.smokeCd / 1000) : "SMOKE",
    tac.smokeCd > 0 ? "cd" : "");
  setBtn("btnTrack", tac.trackArmed ? "TRACK!" : tac.trackCd > 0 ? "TRACK " + Math.ceil(tac.trackCd / 1000) : "TRACK",
    tac.trackArmed ? "armed" : tac.trackCd > 0 ? "cd" : "");
  setBtn("btnSpecial", "AP-X ×" + G.ammo.special, G.ammoType === "special" ? "armed" : tac.specialCd > 0 ? "cd" : "");
  setBtn("btnRepair", p.repairing ? "FIX " + Math.round(clamp(p.repairT / TAC.repairSecs, 0, 1) * 100) + "%" : "REPAIR",
    p.trackBroken ? "armed" : "");
  let kitHint = "";
  if (!p.dead && p.healOver) {
    kitHint = "✚ REPAIRING — HP refilling…";
  } else if (!p.dead && p.hp < p.maxHp) {
    let best = null, bestD = 1450;
    for (const k of G.kits) {
      const d = dist2(p.x, p.y, k.x, k.y);
      if (d < bestD) { bestD = d; best = k; }
    }
    if (best) {
      kitHint = "✚ Repair station " + arrowTo(best.x, best.y) + " " +
        Math.round(bestD / 10) + " m — drive over it to refill HP";
    } else if ((G.kitRespawns || []).length) {
      const next = G.kitRespawns.slice().sort((a, b) => a.at - b.at)[0];
      kitHint = "✚ Next repair station " + arrowTo(next.x, next.y) + " " +
        Math.round(dist2(p.x, p.y, next.x, next.y) / 10) + " m · ready in " +
        Math.max(1, Math.ceil((next.at - now) / 1000)) + "s";
    }
  }
  $("kitHint").textContent = kitHint;
  $("kitHint").classList.toggle("healing", !!p.healOver && !p.dead);
  const playerHidden = !p.dead && (p.hidden || inSmoke(p.x, p.y) ||
    (Math.abs(p.speed || 0) < 30 && now - (p.lastFiredAt || 0) > 2500 && !!coverAt(p.x, p.y)));
  $("hudHidden").classList.toggle("on", !!playerHidden);
  $("hudPad").innerHTML = activePad
    ? '<span class="hudbox">🎮 ' + escapeHtml(activePad.id.slice(0, 34)) + "</span>"
    : '<span class="hudbox">🎮 no controller — click, then press A</span>';
  drawMinimap(now);
}
function scoresHtml() {
  const mvpLine = () => {
    let best = { name: G.callsign + " (you)", kills: G.matchKills };
    const pool = MP.active ? MP.viewEntities : G.bots;
    for (const b of pool) if ((b.kills || 0) > best.kills)
      best = { name: b.name, kills: b.kills || 0 };
    return '<p class="hint" style="font-size:15px">🏆 <strong>MVP: ' + escapeHtml(best.name) +
      "</strong> · " + best.kills + " knockouts · your best streak " + G.bestStreak +
      " · " + G.matchDestroyed + " structures destroyed · +" + G.xpEarned + " XP</p>";
  };
  if (MP.active) {
    const rows = MP.viewEntities.map((e) => ({
      name: e.name + (e.id === MP.myId ? " (you)" : "") + (e.isAI ? " 🤖" : ""),
      team: MP.settings.teams ? e.team : "ffa", color: e.color, kills: e.kills, deaths: e.deaths || 0,
      hp: e.hp > 0 ? Math.round(e.hp) + "/" + e.maxHp : "knocked out",
    })).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    return mvpLine() + "<p class=\"hint\" style=\"font-size:14px\">" + escapeHtml(scoreLine()) + "</p>" +
      '<table class="scores"><tr><th>Tank</th><th>' + (MP.settings.teams ? "Team" : "Colour") +
      "</th><th>Kills</th><th>Deaths</th><th>HP</th></tr>" +
      rows.map((r) => "<tr><td>" + escapeHtml(r.name) + '</td><td style="color:' +
        (r.color || "#fff") + '">' + (MP.settings.teams ? r.team.toUpperCase() : "●") + "</td><td>" +
        r.kills + "</td><td>" + r.deaths + "</td><td>" + r.hp + "</td></tr>").join("") + "</table>";
  }
  const rows = [];
  rows.push({ name: G.callsign + " (you)", team: G.team, kills: G.matchKills, hp: Math.max(0, Math.round(G.player.hp)) + "/" + G.player.maxHp });
  for (const b of G.bots) {
    rows.push({ name: b.name, team: b.team, kills: b.kills || 0,
      hp: b.hp > 0 ? Math.round(b.hp) + "/" + b.maxHp : (b.eliminated ? "eliminated" : "knocked out") });
  }
  rows.sort((a, b) => b.kills - a.kills);
  return mvpLine() + "<p class=\"hint\" style=\"font-size:14px\">" + escapeHtml(scoreLine()) + "</p>" +
    '<table class="scores"><tr><th>Tank</th><th>Team</th><th>Kills</th><th>HP</th></tr>' +
    rows.map((r) => "<tr><td>" + escapeHtml(r.name) + '</td><td style="color:' +
      (r.team === "blue" ? "#7ab8e0" : "#e08a7a") + '">' + r.team.toUpperCase() + "</td><td>" +
      r.kills + "</td><td>" + r.hp + "</td></tr>").join("") + "</table>";
}
function toggleScores(show) {
  const el = $("scoresOverlay");
  const on = show == null ? !el.classList.contains("on") : show;
  if (on) $("scoresBody").innerHTML = scoresHtml();
  el.classList.toggle("on", on);
  menuNav.idx = -1;
}
function showEnd() {
  if (!G.endState) return;
  $("endTitle").textContent = (G.endState.win ? "🏆 " : "") + G.endState.title;
  $("endText").textContent = G.endState.text;
  $("endScores").innerHTML = scoresHtml();
  $("endOverlay").classList.add("on");
  menuNav.idx = -1;
}
/* Track marks + dust from the drive model (solo + multiplayer, local
   only): marks are laid by distance travelled (and hull swing when
   pivoting), darker/wider when the tracks scrub in a turn; dust is
   kicked per track, proportional to that track's ground speed and
   to pivot scrub even at a standstill. */
function updateTrackFx(dt) {
  const p = G.player;
  if (!p) return;
  const q = qualityLevel();
  const mark = (e) => {
    if (e._markX == null) { e._markX = e.x; e._markY = e.y; e._markHull = e.hull; return; }
    const moved = Math.hypot(e.x - e._markX, e.y - e._markY);
    const swung = Math.abs(angleDiff(e._markHull, e.hull));
    if (moved > 23 || (swung > 0.34 && Math.abs(e.turnRate || 0) > 0.25)) {
      const scrub = clamp(Math.abs(e.turnRate || 0) * 0.85 + Math.abs(e.latSlip || 0) / 90, 0, 1);
      G.trackMarks.push({ x: e.x, y: e.y, angle: e.hull, life: 1, scrub });
      e._markX = e.x; e._markY = e.y; e._markHull = e.hull;
    }
  };
  if (!p.dead) mark(p);
  for (const b of G.bots) if (b.hp > 0 && dist2(b.x, b.y, p.x, p.y) < 1000) mark(b);
  if (G.trackMarks.length > 430) G.trackMarks.splice(0, G.trackMarks.length - 430);
  for (const m of G.trackMarks) m.life -= dt * 0.045;
  for (let i = G.trackMarks.length - 1; i >= 0; i--)
    if (G.trackMarks[i].life <= 0) G.trackMarks.splice(i, 1);
  if (q === 0) return;
  G._dustT = (G._dustT || 0) - dt;
  if (G._dustT > 0) return;
  G._dustT = q >= 2 ? 0.055 : 0.11;
  const emit = (e, isPlayer) => {
    const dead = isPlayer ? e.dead : e.hp <= 0;
    if (dead) return;
    const fx = Math.cos(e.hull), fy = Math.sin(e.hull), rx = -fy, ry = fx;
    const scrub = Math.abs(e.turnRate || 0);
    for (const sd of [-1, 1]) {
      const trackSpd = Math.abs(sd < 0 ? (e.trackL || 0) : (e.trackR || 0));
      const intensity = clamp((trackSpd - 26) / 150, 0, 1) + clamp(scrub - 0.3, 0, 0.8) * 0.75;
      if (intensity <= 0.03 || Math.random() > intensity) continue;
      const bx = e.x - fx * 27 + rx * sd * 17, by = e.y - fy * 27 + ry * sd * 17;
      spawnP({ x: bx, y: by,
        vx: -fx * (14 + trackSpd * 0.18) + rx * sd * scrub * 34 + (Math.random() - 0.5) * 20,
        vy: -fy * (14 + trackSpd * 0.18) + ry * sd * scrub * 34 + (Math.random() - 0.5) * 20,
        z: 5, vz: 12 + Math.random() * 18 + scrub * 14, life: 0,
        maxLife: 0.7 + Math.random() * 0.7, size: 4.5 + Math.random() * 5 + scrub * 2,
        kind: "dust", color: CURMAP.id === "desert" ? "rgba(216,178,120,0.52)"
          : G.weather === "rain" ? "rgba(96,82,62,0.42)" : "rgba(178,160,118,0.44)" });
    }
    const load = Math.abs(e.throttle || 0) * 0.6 + clamp(Math.abs(e.speed || 0) / 160, 0, 0.5);
    if (Math.random() < 0.25 + load * 0.65) {
      spawnP({ x: e.x - fx * 31, y: e.y - fy * 31,
        vx: -fx * (20 + load * 22) + 7, vy: -fy * (20 + load * 22) - 4,
        z: 15, vz: 17, life: 0, maxLife: 0.85 + Math.random() * 0.5,
        size: 3.2 + Math.random() * 2.6, kind: "exhaust", color: "rgba(88,88,84,0.4)" });
    }
  };
  emit(p, true);
  for (const b of G.bots) if (b.hp > 0 && dist2(b.x, b.y, p.x, p.y) < 950) emit(b, false);
}
/* ---------- main loop ---------- */
let lastFrame = performance.now();
function frame() {
  requestAnimationFrame(frame);
  const now = performance.now();
  const frameMs = now - lastFrame;
  const dt = clamp(frameMs / 1000, 0, 0.05);
  lastFrame = now;
  if (G.screen === "battle" && frameMs > 0 && frameMs < 4000) qualityTick(frameMs);
  try {
    /* poll controller every frame, everywhere */
    activePad = pickGamepad();
    padSnap = activePad ? snapshotPad(activePad) : null;
    padInput = activePad ? parsePad(activePad, padMapping) : null;
    if (!AU.ctx && padInput && padInput.pressed && padInput.pressed.some(Boolean)) audioUnlock();
    audioTick(now, dt);
    calTick();
    updatePadPanel(now);
    if (G.screen === "lobby") {
      menuNavTick(now);
      drawHomeBackdrop(now);
      return;
    }
    /* battle */
    const inp = cal.step !== null ? null : padInput;
    padRepairHeld = inp ? inp.repairHeld : false;
    if (inp && padPrevActions) {
      const prev = padPrevActions;
      const edge = (k) => inp.actions[k] && !prev[k];
      const inBattle = !G.paused && !G.endState;
      if (inBattle && edge("ammo")) cycleAmmo();
      if (inBattle && edge("mine")) tryDeployMine();
      if (inBattle && edge("smoke")) tryThrowSmoke();
      if (inBattle && edge("track")) tryToggleTrack();
      if (inBattle && edge("special")) selectAmmo("special");
      if (inBattle && edge("repair") && G.player && G.player.trackBroken) {
        tryStartRepair();
      } else if (inBattle && edge("repair") && MP.active) {
        say("Hold X to repair your tank slowly (slower driving, no firing while repairing). Repair stations refill 60% HP over ~2 seconds. Broken tracks: tap X for the 3.0s track repair.");
      } else if (inBattle && edge("repair")) {
        const p = G.player;
        const repairable =
          G.trucks.some((x) => x.hp > 0 && x.hp < x.maxHp && dist2(x.x, x.y, p.x, p.y) < 130) ||
          G.structures.some((x) => x.team === G.team && x.hp > 0 && x.hp < x.maxHp &&
            dist2(x.x + x.w / 2, x.y + x.h / 2, p.x, p.y) < 170);
        if (!repairable) say("Hold X near a damaged convoy truck or your base structures to repair them. Repair kits and supply drops are collected by driving over them.");
      }
      if (inBattle && (edge("squadPrev") || edge("squadNext"))) {
        const order = ["follow", "defend", "attack"];
        const i = order.indexOf(G.squadCmd);
        G.squadCmd = order[(i + (edge("squadNext") ? 1 : order.length - 1)) % order.length];
        sfx.squad();
        say("Squad: " + G.squadCmd.toUpperCase() + ".");
      }
      if (edge("scoreboard") && !G.endState) toggleScores();
      if (G.endState) {
        if ($("endOverlay").classList.contains("on")) menuNavTick(now);
      } else if (edge("pause")) {
        if ($("scoresOverlay").classList.contains("on")) toggleScores(false);
        else setPaused(!G.paused);
      } else if (G.paused || $("scoresOverlay").classList.contains("on")) {
        menuNavTick(now);
      }
    }
    padPrevActions = inp ? inp.actions : null;
    const playing = !G.paused && !G.endState;
    if (G.player) {
      G.chaseAngle = angleLerp(G.chaseAngle, G.player.hull, Math.min(1, dt * 3.4));
    }
    if (MP.active) {
      mpFrame(dt, now, inp);
    } else if (playing) {
      updatePlayer(dt, now, inp);
      updateBots(dt, now);
      separateTanks([G.player, ...G.bots,
        ...G.trucks.filter((t) => t.hp > 0).map((t) => Object.assign(t, { immovable: true, hp: t.hp }))]);
      updateShells(dt);
      updateTacticalSolo(dt, now);
      updateMode(dt, now);
      updateTrackFx(dt);
    } else if (!G.paused) {
      updateShells(dt);
    }
    G.particles = G.particles.filter((pt) => (pt.life += dt) < pt.maxLife + (pt.delay || 0));
    for (const pt of G.particles) {
      if (pt.delay && pt.life < pt.delay) continue;
      pt.x += pt.vx * dt; pt.y += pt.vy * dt;
      const drag = pt.kind === "spark" || pt.kind === "dirt" ? 0.985 : 0.94;
      pt.vx *= drag; pt.vy *= drag;
      if (pt.kind === "dirt" || pt.kind === "spark" || pt.kind === "leaf") {
        pt.vz = (pt.vz || 0) - (pt.kind === "leaf" ? 130 : 340) * dt;
      } else if (pt.kind === "smoke" || pt.kind === "exhaust") {
        pt.vz = (pt.vz || 0) * 0.985 + 7 * dt;
        pt.vx += 5.5 * dt; /* wind drift */
      } else if (pt.kind === "fire") {
        pt.vz = (pt.vz || 0) * 0.96;
      } else if (pt.kind === "dust") {
        pt.vz = (pt.vz || 0) * 0.94;
      }
      pt.z = (pt.z || 14) + (pt.vz || 0) * dt;
      if (pt.z < 3) {
        pt.z = 3;
        if (pt.kind === "dirt" || pt.kind === "spark") { pt.vz = Math.abs(pt.vz || 0) * 0.32; pt.vx *= 0.7; pt.vy *= 0.7; }
        else pt.vz = 0;
      }
    }
    G.floatTexts = G.floatTexts.filter((ft) => ft.until > now);
    if (G.player) G.player.shake = Math.max(0, G.player.shake - dt * 26);
    drawBattle(now);
    updateHud(false);
  } catch (err) {
    if (!frame._logged) { frame._logged = true; console.error("tank game frame error", err); }
  }
}
