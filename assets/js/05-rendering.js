/* ===== FILE: assets/js/05-rendering.js ===== */
/* ---------- battlefield rendering (COD-style chase POV, stylized realism) ---------- */
const canvas = $("gameCanvas");
const ctx = canvas.getContext("2d");
function resizeCanvas() {
  const w = window.innerWidth, h = window.innerHeight;
  const dpr = qualityDpr();
  G.size.w = Math.max(280, w); G.size.h = Math.max(280, h);
  canvas.width = Math.round(G.size.w * dpr);
  canvas.height = Math.round(G.size.h * dpr);
}
window.addEventListener("resize", resizeCanvas);

function drawBattle(now) {
  const g = ctx, p = G.player;
  if (!p) return;
  const dpr = qualityDpr();
  const QL = qualityLevel();
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const W = G.size.w, H = G.size.h;
  const elev = (settings.viewAngle * Math.PI) / 180;
  const pitch = Math.max(0.2, elev - 0.24);
  const backDist = W < 640 ? 235 : 215;
  const camH = backDist * Math.tan(elev);
  const f = { x: Math.cos(G.chaseAngle), y: Math.sin(G.chaseAngle) };
  const r = { x: -f.y, y: f.x };
  const camX = p.x - f.x * backDist, camY = p.y - f.y * backDist;
  const focal = Math.max(H * 0.74, W * 0.52);
  G.cam = { x: camX, y: camY, z: camH, angle: G.chaseAngle, pitch, focal };
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const shakeAmp = REDUCED_MOTION ? p.shake * 0.25 : p.shake;
  const shakeX = (Math.random() - 0.5) * shakeAmp;
  const shakeY = (Math.random() - 0.5) * shakeAmp;
  const horizonY = H / 2 - Math.tan(pitch) * focal + shakeY;
  const toCam = (pt) => {
    const dx = pt[0] - camX, dy = pt[1] - camY;
    const along = dx * f.x + dy * f.y;
    const side = dx * r.x + dy * r.y;
    return { x: side, y: along * sp + (pt[2] - camH) * cp, z: along * cp - (pt[2] - camH) * sp };
  };
  const project = (pt) => {
    const c = toCam(pt);
    if (c.z < 24) return null;
    return { x: W / 2 + (c.x / c.z) * focal + shakeX, y: H / 2 - (c.y / c.z) * focal + shakeY, depth: c.z, scale: focal / c.z };
  };
  const depthOf = (x, y, z) => toCam([x, y, z || 0]).z;
  const poly3 = (pts, fill, stroke) => {
    let cam = pts.map(toCam);
    const clipped = [];
    for (let i = 0; i < cam.length; i++) {
      const a = cam[i], b = cam[(i + 1) % cam.length];
      if (a.z >= 24) clipped.push(a);
      if ((a.z >= 24) !== (b.z >= 24)) {
        const t = (24 - a.z) / (b.z - a.z);
        clipped.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: 24 });
      }
    }
    cam = clipped;
    if (cam.length < 3) return;
    let minZ = Infinity, sumZ = 0;
    for (const c of cam) { if (c.z < minZ) minZ = c.z; sumZ += c.z; }
    const fogDepth = minZ + (sumZ / cam.length - minZ) * 0.45;
    g.beginPath();
    cam.forEach((c, i) => {
      const sx = W / 2 + (c.x / c.z) * focal + shakeX;
      const sy = H / 2 - (c.y / c.z) * focal + shakeY;
      if (i === 0) g.moveTo(sx, sy); else g.lineTo(sx, sy);
    });
    g.closePath();
    g.fillStyle = fogged(fill, fogDepth, FOG); g.fill();
    if (stroke) { g.strokeStyle = fogged(stroke, fogDepth, FOG); g.lineWidth = 1.4; g.stroke(); }
  };
  const line3 = (a, b, color, widthWorld) => {
    const pa = project(a), pb = project(b);
    if (!pa || !pb) return;
    g.strokeStyle = fogged(color, (pa.depth + pb.depth) / 2, FOG);
    g.lineWidth = Math.max(1, widthWorld * ((pa.scale + pb.scale) / 2));
    g.lineCap = "round";
    g.beginPath(); g.moveTo(pa.x, pa.y); g.lineTo(pb.x, pb.y); g.stroke();
  };
  const circle3 = (x, y, z, radiusWorld, fill) => {
    const pr = project([x, y, z]);
    if (!pr) return;
    g.fillStyle = fogged(fill, pr.depth, FOG);
    g.beginPath(); g.arc(pr.x, pr.y, Math.max(1, radiusWorld * pr.scale), 0, Math.PI * 2); g.fill();
  };
  const ring3 = (x, y, z, radiusWorld, stroke, width) => {
    const pts = [];
    for (let k = 0; k < 36; k++) {
      const a = (k / 36) * Math.PI * 2;
      const pr = project([x + Math.cos(a) * radiusWorld, y + Math.sin(a) * radiusWorld, z]);
      if (pr) pts.push(pr);
    }
    if (pts.length < 3) return;
    g.strokeStyle = fogged(stroke, depthOf(x, y, z), FOG); g.lineWidth = width || 3;
    g.beginPath();
    pts.forEach((pr, i) => (i === 0 ? g.moveTo(pr.x, pr.y) : g.lineTo(pr.x, pr.y)));
    g.closePath(); g.stroke();
  };
  const DESERT = CURMAP.id === "desert";
  /* atmospheric perspective: per-map haze the whole scene melts into */
  const FOG = G.weather === "sandstorm" ? { r:206, g:168, b:112, near:140, far:1150, max:0.82, key:"storm" }
    : G.weather === "fog" ? { r:203, g:209, b:198, near:220, far:1400, max:0.8, key:"fog" }
    : G.weather === "rain" ? { r:158, g:174, b:180, near:420, far:2100, max:0.55, key:"rain" }
    : G.weather === "dust" ? { r:216, g:186, b:140, near:320, far:1750, max:0.62, key:"dust" }
    : DESERT ? { r:240, g:222, b:182, near:760, far:2900, max:0.52, key:"desert" }
    : { r:228, g:218, b:190, near:680, far:2700, max:0.5, key:"normandy" };
  const groundEllipse = (x, y, rx, ry, fill, rot) => {
    const pts = [];
    const ca = Math.cos(rot || 0), sa = Math.sin(rot || 0);
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const ex = Math.cos(a) * rx, ey = Math.sin(a) * ry;
      pts.push([x + ex * ca - ey * sa, y + ex * sa + ey * ca, 0.55]);
    }
    poly3(pts, fill);
  };
  /* sky: late-afternoon light, sun in the west-northwest (hotter in the desert) */
  const SUN_AZ = -2.25;
  const sky = g.createLinearGradient(0, 0, 0, Math.max(1, horizonY));
  if (G.weather === "sandstorm") { sky.addColorStop(0, "#8a6a42"); sky.addColorStop(0.6, "#b28a58"); sky.addColorStop(1, "#d9b47e"); }
  else if (G.weather === "fog") { sky.addColorStop(0, "#aeb6b0"); sky.addColorStop(0.75, "#c9cec2"); sky.addColorStop(1, "#dde0d2"); }
  else if (G.weather === "rain") { sky.addColorStop(0, "#4e6376"); sky.addColorStop(0.65, "#7e94a4"); sky.addColorStop(1, "#aeb4a8"); }
  else if (G.weather === "dust") { sky.addColorStop(0, "#a8895e"); sky.addColorStop(0.65, "#c8ab7c"); sky.addColorStop(1, "#e0c69c"); }
  else if (DESERT) { sky.addColorStop(0, "#3f7fb8"); sky.addColorStop(0.38, "#7fb2d4"); sky.addColorStop(0.68, "#cfd9c2"); sky.addColorStop(0.88, "#f0dcab"); sky.addColorStop(1, "#f8e3ac"); }
  else { sky.addColorStop(0, "#4a83b4"); sky.addColorStop(0.4, "#84aec9"); sky.addColorStop(0.68, "#c3cfb4"); sky.addColorStop(0.88, "#ecd9ac"); sky.addColorStop(1, "#f4dfae"); }
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  /* sun disc + warm glow, placed by true bearing */
  const sunRel = angleDiff(G.chaseAngle, SUN_AZ);
  const sunX = W / 2 + Math.tan(clamp(sunRel, -1.25, 1.25)) * focal;
  const sunY = Math.max(26, horizonY - H * 0.3);
  if (G.weather !== "fog" && G.weather !== "rain") {
    const glowR = Math.max(W, H) * 0.62;
    const sunGrad = g.createRadialGradient(sunX, sunY, 6, sunX, sunY, glowR);
    sunGrad.addColorStop(0, G.weather === "dust" || G.weather === "sandstorm" ? "rgba(255,205,140,0.55)" : "rgba(255,238,190,0.8)");
    sunGrad.addColorStop(0.25, "rgba(255,224,165,0.32)");
    sunGrad.addColorStop(1, "rgba(255,224,165,0)");
    g.fillStyle = sunGrad;
    g.fillRect(0, 0, W, Math.max(0, horizonY + 30));
    if (Math.abs(sunRel) < 1.15) {
      if (QL === 2 && G.weather === "clear" && !REDUCED_MOTION) {
        /* soft light shafts fanning from the sun */
        g.save();
        g.globalCompositeOperation = "lighter";
        for (let i = 0; i < 7; i++) {
          const ang = 0.5 + i * 0.34 + Math.sin(now / 9000 + i) * 0.02;
          const len = Math.max(W, H) * 0.85;
          const spread = 0.045 + (i % 3) * 0.02;
          const grad = g.createLinearGradient(sunX, sunY,
            sunX + Math.cos(ang) * len, sunY + Math.sin(ang) * len);
          grad.addColorStop(0, "rgba(255,232,178,0.10)");
          grad.addColorStop(1, "rgba(255,232,178,0)");
          g.fillStyle = grad;
          g.beginPath();
          g.moveTo(sunX, sunY);
          g.lineTo(sunX + Math.cos(ang - spread) * len, sunY + Math.sin(ang - spread) * len);
          g.lineTo(sunX + Math.cos(ang + spread) * len, sunY + Math.sin(ang + spread) * len);
          g.closePath(); g.fill();
        }
        g.restore();
      }
      const halo = g.createRadialGradient(sunX, sunY, 18, sunX, sunY, 120);
      halo.addColorStop(0, "rgba(255,246,210,0.85)");
      halo.addColorStop(0.35, "rgba(255,236,186,0.38)");
      halo.addColorStop(1, "rgba(255,236,186,0)");
      g.fillStyle = halo;
      g.beginPath(); g.arc(sunX, sunY, 120, 0, Math.PI * 2); g.fill();
      g.fillStyle = "rgba(255,252,232,0.98)";
      g.beginPath(); g.arc(sunX, sunY, 20, 0, Math.PI * 2); g.fill();
    }
  }
  /* layered drifting clouds (two depths, parallax with heading) */
  const cloudLayers = QL === 0 ? [1] : [0, 1];
  for (const layer of cloudLayers) {
    const n = layer === 0 ? 6 : 8;
    const drift = now * (layer === 0 ? 0.0035 : 0.0075);
    for (let i = 0; i < n; i++) {
      const span = W + 460;
      const cx = (((i * 389 + layer * 173 + drift - G.chaseAngle * (layer === 0 ? 150 : 300)) % span) + span) % span - 230;
      const cy = (layer === 0 ? 26 : 58) + ((i * 53 + layer * 29) % 3) * 40;
      if (cy > horizonY - 20) continue;
      const sc = layer === 0 ? 0.75 : 1.25;
      const shadeC = G.weather === "rain" ? "rgba(96,110,122,0.72)"
        : G.weather === "fog" ? "rgba(205,210,202,0.55)"
        : G.weather === "dust" || G.weather === "sandstorm" ? "rgba(196,168,128,0.6)" : "rgba(255,252,244,0.9)";
      const under = G.weather === "clear" ? "rgba(168,184,198,0.6)" : shadeC;
      const litTop = G.weather === "clear" ? "rgba(255,244,214,0.95)" : shadeC;
      g.fillStyle = under; /* cool shaded belly, flatter base */
      g.beginPath();
      g.ellipse(cx, cy + 10 * sc, 76 * sc, 14 * sc, 0, 0, Math.PI * 2);
      g.ellipse(cx + 48 * sc, cy + 13 * sc, 50 * sc, 11 * sc, 0, 0, Math.PI * 2);
      g.ellipse(cx - 52 * sc, cy + 12 * sc, 42 * sc, 10 * sc, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = shadeC;
      g.beginPath();
      g.ellipse(cx - 34 * sc, cy + 2 * sc, 46 * sc, 17 * sc, 0, 0, Math.PI * 2);
      g.ellipse(cx + 6 * sc, cy - 7 * sc, 58 * sc, 22 * sc, 0, 0, Math.PI * 2);
      g.ellipse(cx + 50 * sc, cy + 3 * sc, 42 * sc, 15 * sc, 0, 0, Math.PI * 2);
      g.ellipse(cx - 6 * sc, cy - 16 * sc, 34 * sc, 15 * sc, 0, 0, Math.PI * 2);
      g.fill();
      if (QL === 2 && G.weather === "clear") { /* sun-kissed crowns */
        g.fillStyle = litTop;
        g.beginPath();
        g.ellipse(cx - 2 * sc, cy - 18 * sc, 30 * sc, 10 * sc, -0.12, 0, Math.PI * 2);
        g.ellipse(cx + 40 * sc, cy - 6 * sc, 24 * sc, 8 * sc, -0.1, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  /* occasional bird flock crossing the sky */
  if (G.weather === "clear" && QL > 0) {
    const cycle = (now % 34000) / 34000;
    if (cycle < 0.24 && horizonY > 90) {
      const bx = -80 + (cycle / 0.24) * (W + 160);
      const by = horizonY * 0.34 + Math.sin(now / 900) * 12;
      g.strokeStyle = "rgba(38,42,46,0.75)"; g.lineWidth = 1.8; g.lineCap = "round";
      for (let i = 0; i < 7; i++) {
        const ox = -Math.abs(i - 3) * 17, oy = Math.abs(i - 3) * 8;
        const flap = Math.sin(now / 130 + i * 1.3) * 4.5;
        g.beginPath();
        g.moveTo(bx + ox - 7, by + oy + flap);
        g.quadraticCurveTo(bx + ox, by + oy - 3, bx + ox + 7, by + oy + flap);
        g.stroke();
      }
    }
  }
  /* distant ridge silhouette (bocage + spire, or desert mountains), then haze */
  if (horizonY > 30) {
    const par = -G.chaseAngle * 90;
    if (DESERT) {
      /* far dune ridge */
      g.fillStyle = G.weather === "sandstorm" ? "rgba(168,132,88,0.85)" : "rgba(216,178,116,0.9)";
      g.beginPath(); g.moveTo(0, horizonY + 2);
      for (let x = 0; x <= W; x += 52) {
        const hgt = 10 + 13 * (0.5 + 0.5 * Math.sin((x + par * 0.6) * 0.006 + 1.2));
        g.lineTo(x, horizonY - hgt);
      }
      g.lineTo(W, horizonY + 2); g.closePath(); g.fill();
      /* jagged rocky mountains */
      g.fillStyle = G.weather === "sandstorm" ? "rgba(122,92,64,0.9)" : "rgba(128,96,72,0.92)";
      g.beginPath(); g.moveTo(0, horizonY + 2);
      for (let x = 0; x <= W; x += 38) {
        const peak = 16 + 34 * Math.abs(Math.sin((x + par) * 0.0085)) + 12 * Math.sin((x + par) * 0.031);
        g.lineTo(x, horizonY - Math.max(8, peak));
      }
      g.lineTo(W, horizonY + 2); g.closePath(); g.fill();
      g.fillStyle = "rgba(96,70,52,0.55)";
      g.beginPath(); g.moveTo(0, horizonY + 2);
      for (let x = 0; x <= W; x += 38) {
        const peak = 10 + 22 * Math.abs(Math.sin((x + par + 90) * 0.0085 + 0.7));
        g.lineTo(x, horizonY - Math.max(5, peak));
      }
      g.lineTo(W, horizonY + 2); g.closePath(); g.fill();
      if (QL > 0 && G.weather !== "sandstorm") { /* flat-top mesas with strata bands */
        for (let i = 0; i < 3; i++) {
          const span = W + 700;
          const mx = (((i * 613 + par * 0.35) % span) + span) % span - 350;
          const mw = 230 + i * 70, mh = 40 + i * 13;
          g.fillStyle = "rgba(146,108,76,0.66)";
          g.beginPath();
          g.moveTo(mx, horizonY + 2); g.lineTo(mx + mw * 0.16, horizonY - mh);
          g.lineTo(mx + mw * 0.84, horizonY - mh); g.lineTo(mx + mw, horizonY + 2);
          g.closePath(); g.fill();
          g.strokeStyle = "rgba(110,80,54,0.55)"; g.lineWidth = 2;
          for (let b = 1; b <= 2; b++) {
            const by = horizonY - mh + b * mh * 0.3;
            g.beginPath();
            g.moveTo(mx + mw * (0.16 - b * 0.045), by);
            g.lineTo(mx + mw * (0.84 + b * 0.045), by);
            g.stroke();
          }
          g.fillStyle = "rgba(238,214,170,0.5)";
          g.fillRect(mx + mw * 0.16, horizonY - mh - 2.5, mw * 0.68, 3);
        }
      }
    } else {
    /* far blue-green hills, then the near bocage tree line */
    g.fillStyle = G.weather === "fog" ? "rgba(158,166,156,0.75)" : "rgba(116,134,112,0.72)";
    g.beginPath(); g.moveTo(0, horizonY + 2);
    for (let x = 0; x <= W; x += 54) {
      const hgt = 22 + 20 * (0.5 + 0.5 * Math.sin((x + par * 0.45) * 0.005 + 2.1));
      g.lineTo(x, horizonY - hgt);
    }
    g.lineTo(W, horizonY + 2); g.closePath(); g.fill();
    g.fillStyle = G.weather === "fog" ? "rgba(150,158,148,0.85)" : "rgba(76,92,58,0.9)";
    g.beginPath();
    g.moveTo(0, horizonY + 2);
    for (let x = 0; x <= W; x += 34) {
      const hgt = 8 + 10 * (0.5 + 0.5 * Math.sin((x + par) * 0.011)) + 5 * Math.sin((x + par) * 0.037);
      g.lineTo(x, horizonY - hgt);
    }
    g.lineTo(W, horizonY + 2); g.closePath(); g.fill();
    if (QL > 0) { /* tree crowns along the bocage line */
      g.fillStyle = G.weather === "fog" ? "rgba(140,150,140,0.8)" : "rgba(62,80,46,0.9)";
      for (let x = 8; x <= W; x += 58) {
        const hgt = 12 + 8 * (0.5 + 0.5 * Math.sin((x + par) * 0.013 + 1));
        g.beginPath(); g.arc(x, horizonY - hgt, 9 + (x % 3) * 2.4, 0, Math.PI * 2); g.fill();
      }
    }
    const spireX = (((W * 0.68 + par * 0.6) % (W + 240)) + W + 240) % (W + 240) - 120;
    g.fillStyle = "rgba(70,76,64,0.92)";
    g.fillRect(spireX - 13, horizonY - 26, 26, 28);
    g.beginPath();
    g.moveTo(spireX - 6, horizonY - 26); g.lineTo(spireX, horizonY - 58); g.lineTo(spireX + 6, horizonY - 26);
    g.closePath(); g.fill();
    g.fillStyle = "rgba(255,214,140,0.85)";
    g.fillRect(spireX - 2.5, horizonY - 20, 5, 8);
    }
    const haze = g.createLinearGradient(0, horizonY - 56, 0, horizonY + 46);
    haze.addColorStop(0, "rgba(238,230,205,0)");
    haze.addColorStop(0.55, G.weather === "fog" ? "rgba(216,220,208,0.75)" : "rgba(242,226,188,0.42)");
    haze.addColorStop(1, "rgba(242,226,188,0)");
    g.fillStyle = haze;
    g.fillRect(0, horizonY - 56, W, 102);
  }
  g.fillStyle = DESERT ? (G.weather === "sandstorm" ? "#b28a58" : "#d9b47e")
    : G.weather === "rain" ? "#55603a" : G.weather === "dust" ? "#7a7444" : "#66713f";
  g.fillRect(0, Math.max(0, horizonY), W, H);

  const groundItems = [], items = [];
  const viewDist = G.weather === "sandstorm" ? 980 : G.weather === "fog" ? 1250 : G.weather === "rain" ? 1850 : G.weather === "dust" ? 1550 : 2500;
  const pushGround = (x, y, draw) => {
    const d = depthOf(x, y, 0);
    if (d > -160 && d < viewDist + 300) groundItems.push({ depth: d, draw });
  };
  const occludesPlayer = (cx, cy, r, hgt) => {
    if (!hgt || hgt < 30 || p.dead) return false;
    const vx = p.x - camX, vy = p.y - camY;
    const len2 = vx * vx + vy * vy || 1;
    const t = ((cx - camX) * vx + (cy - camY) * vy) / len2;
    if (t < 0.1 || t > 0.95) return false;
    const px = camX + vx * t, py = camY + vy * t;
    return Math.hypot(cx - px, cy - py) < r;
  };
  const pushItem = (x, y, z, draw, opts) => {
    opts = opts || {};
    const d = opts.depth != null ? opts.depth
      : depthOf(opts.depthX != null ? opts.depthX : x, opts.depthY != null ? opts.depthY : y, z);
    if (d <= -160 || d >= viewDist + 400) return;
    if (opts.fadeR && occludesPlayer(x, y, opts.fadeR, opts.fadeH)) {
      items.push({ depth: d, draw: () => { g.globalAlpha = 0.32; draw(); g.globalAlpha = 1; } });
    } else {
      items.push({ depth: d, draw });
    }
  };
  /* ground: sea/beach/fields (Normandy) or sand/dunes/rock (desert), then roads */
  if (!DESERT) {
  for (let sx0 = 0; sx0 < WORLD.w; sx0 += 300) {
    pushGround(sx0 + 150, 90, () => {
      poly3([[sx0,0,0],[sx0+300,0,0],[sx0+300,188,0],[sx0,188,0]], "#2e5a74");
      poly3([[sx0,64,0.2],[sx0+300,64,0.2],[sx0+300,188,0.2],[sx0,188,0.2]], "#386e8a");
      poly3([[sx0,118,0.3],[sx0+300,118,0.3],[sx0+300,188,0.3],[sx0,188,0.3]], "#45829c");
      poly3([[sx0,156,0.4],[sx0+300,156,0.4],[sx0+300,188,0.4],[sx0,188,0.4]], "#5796ac");
      if (QL > 0) {
        for (let i = 0; i < 7; i++) {
          const wx = sx0 + ((i * 97 + Math.sin(now / 1600 + i + sx0) * 22) % 260);
          const wy = 22 + ((i * 53 + sx0) % 148);
          line3([wx, wy, 0.5], [wx + 30 + (i % 4) * 13, wy, 0.5], "rgba(224,242,248,0.42)", 2.2);
        }
        if (QL === 2 && G.weather === "clear") /* sun glint path on the water */
          for (let i = 0; i < 6; i++) {
            const gx = sx0 + 30 + hash2(sx0, i * 3.3 + Math.floor(now / 700)) * 240;
            const gy = 30 + hash2(i * 7.7, sx0) * 140;
            line3([gx, gy, 0.55], [gx + 13, gy, 0.55], "rgba(255,240,196,0.75)", 2.4);
          }
      }
    });
  }
  pushGround(1200, 260, () => {
    poly3([[0,188,0],[WORLD.w,188,0],[WORLD.w,338,0],[0,338,0]], "#dcc794");
    poly3([[0,188,0.25],[WORLD.w,188,0.25],[WORLD.w,238,0.25],[0,238,0.25]], "#bfa878"); /* wet band */
    /* animated surf edge */
    for (let band = 0; band < 3; band++) {
      const fy = 186 + band * 17 + Math.sin(now / 850 + band * 1.7) * 6;
      const pts = [];
      for (let x = 0; x <= WORLD.w; x += 160) pts.push([x, fy + Math.sin(now / 700 + x * 0.004 + band) * 4.5, 0.5]);
      for (let i = 0; i < pts.length - 1; i++) {
        line3(pts[i], pts[i + 1], "rgba(248,252,250," + (0.85 - band * 0.24) + ")", 5 - band);
      }
    }
    if (QL > 0) for (let i = 0; i < 18; i++) {
      const rx = (i * 263) % WORLD.w, ry = 252 + (i * 47) % 74;
      line3([rx, ry, 0.4], [rx + 52, ry + 5, 0.4], "rgba(176,152,104,0.5)", 2.4);
    }
    if (QL > 0) { /* wet-sand sheen + pebble speckle + dune grass */
      poly3([[0,196,0.45],[WORLD.w,196,0.45],[WORLD.w,224,0.45],[0,224,0.45]], "rgba(214,226,228,0.28)");
      for (let i = 0; i < 42; i++) {
        const px = hash2(i * 3.1, 44) * WORLD.w, py = 238 + hash2(9, i * 5.7) * 92;
        circle3(px, py, 1.2, 2.6 + hash2(i, 2) * 3.4, i % 3 ? "rgba(150,132,102,0.65)" : "rgba(110,102,92,0.65)");
      }
      if (QL === 2) for (let i = 0; i < 30; i++) {
        const gx = hash2(i * 7.3, 81) * WORLD.w, gy = 306 + hash2(3, i * 4.9) * 28;
        line3([gx, gy, 0], [gx - 3, gy, 10], "#7d8a52", 1.7);
        line3([gx, gy, 0], [gx + 3, gy, 12], "#8a9458", 1.7);
      }
    }
  });
  const fieldColors = ["#66713c","#5d6c38","#71804a","#7d7f47","#5a6836","#8a8a52","#647440","#757a44"];
  for (let gy = 338; gy < WORLD.h; gy += 190) {
    for (let gx = 0; gx < WORLD.w; gx += 260) {
      const ci = Math.abs((gx * 7 + gy * 13) >> 4) % fieldColors.length;
      const col = fieldColors[ci];
      pushGround(gx + 130, gy + 95, () => {
        poly3([[gx,gy,0],[gx+260,gy,0],[gx+260,gy+190,0],[gx,gy+190,0]], ci === 5 ? "#77684a" : col);
        if (QL > 0) { /* mottled grass / earth variation inside the field */
          for (let i = 0; i < 4; i++) {
            const mx = gx + 34 + hash2(gx + i * 17, gy) * 192;
            const my = gy + 26 + hash2(gy, gx + i * 23) * 138;
            groundEllipse(mx, my, 34 + hash2(i, gx) * 46, 18 + hash2(gy, i) * 22,
              i % 2 ? "rgba(52,66,34,0.2)" : "rgba(168,158,102,0.17)", hash2(gx, gy + i) * 3);
          }
        }
        if (QL > 0 && ci % 3 === 0) { /* ploughed furrows */
          for (let fx = gx + 18; fx < gx + 250; fx += 26) {
            line3([fx, gy + 6, 0.35], [fx, gy + 184, 0.35], "rgba(52,46,30,0.28)", 4.5);
          }
        }
        if (QL > 0 && ci % 4 === 1) { /* crop rows */
          for (let fy = gy + 16; fy < gy + 182; fy += 22) {
            line3([gx + 8, fy, 0.35], [gx + 252, fy, 0.35], "rgba(240,230,170,0.16)", 5);
          }
        }
        poly3([[gx,gy,0.3],[gx+260,gy,0.3],[gx+260,gy+7,0.3],[gx,gy+7,0.3]], "rgba(44,54,30,0.5)");
        if (QL > 0 && (ci + ((gy / 190) | 0)) % 2 === 0) { /* bocage hedgerow along the field edge */
          for (let hx = gx + 12; hx < gx + 252; hx += 30) {
            const hr = 5.5 + hash2(hx, gy) * 4;
            const jy = (hash2(gy, hx) - 0.5) * 7;
            circle3(hx, gy + 3 + jy, 6, hr, hash2(gy, hx) > 0.5 ? "rgba(60,85,42,0.85)" : "rgba(51,74,36,0.85)");
            if (QL === 2) circle3(hx - 2.5, gy + 1 + jy, 9.5, hr * 0.55, "rgba(88,116,56,0.85)");
          }
        }
      });
    }
  }
  } else {
    const sandColors = ["#dcb87e","#e3c189","#d4ae72","#e8c992","#d9b47e","#cfa96e","#e0ba80","#d6b078"];
    for (let gy = 0; gy < WORLD.h; gy += 190) {
      for (let gx = 0; gx < WORLD.w; gx += 260) {
        const ci = Math.abs((gx * 7 + gy * 13) >> 4) % sandColors.length;
        const rocky = gy < 620 && gx > 650 && gx < 1750;
        const col = rocky ? ["#c2a071","#b89468","#c9a878"][ci % 3] : sandColors[ci];
        pushGround(gx + 130, gy + 95, () => {
          poly3([[gx,gy,0],[gx+260,gy,0],[gx+260,gy+190,0],[gx,gy+190,0]], col);
          if (QL > 0) { /* bleached / shadowed sand mottling + pebble speckle */
            for (let i = 0; i < 3; i++) {
              const mx = gx + 36 + hash2(gx + i * 19, gy + 4) * 188;
              const my = gy + 28 + hash2(gy + 8, gx + i * 29) * 134;
              groundEllipse(mx, my, 40 + hash2(i + 2, gx) * 52, 16 + hash2(gy, i + 5) * 20,
                i % 2 ? "rgba(246,226,178,0.22)" : "rgba(186,148,96,0.2)", hash2(gx + i, gy) * 3);
            }
            if (QL === 2) for (let i = 0; i < 7; i++) {
              const px = gx + 14 + hash2(gx + i * 31, gy) * 232;
              const py = gy + 12 + hash2(gy + i * 13, gx) * 166;
              circle3(px, py, 1.4, 2.2 + hash2(i, gy) * 3.6,
                rocky ? "rgba(122,94,64,0.7)" : "rgba(168,134,88,0.6)");
            }
          }
          if (QL > 0) { /* wind ripples / dune crest curves */
            for (let k = 0; k < 3; k++) {
              const yy = gy + 34 + k * 58 + (ci % 3) * 9;
              const pts = [];
              for (let fx = gx + 8; fx <= gx + 252; fx += 42)
                pts.push([fx, yy + Math.sin(fx * 0.012 + ci + k * 2) * 9, 0.35]);
              for (let i = 0; i < pts.length - 1; i++)
                line3(pts[i], pts[i + 1], rocky ? "rgba(120,92,60,0.4)" : "rgba(178,140,84,0.42)", 3.6);
            }
            if (rocky) for (let i = 0; i < 5; i++) {
              const rx = gx + 30 + ((i * 67 + ci * 31) % 200), ry = gy + 26 + ((i * 43 + ci * 17) % 140);
              circle3(rx, ry, 3, 7 + (i % 3) * 3, "rgba(130,100,70,0.65)");
            }
          }
        });
      }
    }
    /* oasis ponds (visual; palms cluster around them) */
    for (const pond of [[150,1180,72,44],[1235,655,84,46]]) {
      pushGround(pond[0], pond[1], () => {
        groundEllipse(pond[0], pond[1], pond[2] + 22, pond[3] + 16, "rgba(178,140,92,0.8)");
        groundEllipse(pond[0], pond[1], pond[2] + 9, pond[3] + 7, "rgba(140,116,80,0.85)");
        groundEllipse(pond[0], pond[1], pond[2], pond[3], "#35707f");
        groundEllipse(pond[0] - pond[2] * 0.18, pond[1] - pond[3] * 0.18, pond[2] * 0.62, pond[3] * 0.56, "#468a99");
        groundEllipse(pond[0] - pond[2] * 0.3, pond[1] - pond[3] * 0.3, pond[2] * 0.34, pond[3] * 0.3, "#5aa2ae");
        if (QL > 0) {
          const shimmer = Math.sin(now / 900 + pond[0]) * 8;
          line3([pond[0] - pond[2] * 0.5 + shimmer, pond[1], 0.6],
                [pond[0] + pond[2] * 0.4 + shimmer, pond[1] + 3, 0.6], "rgba(226,246,248,0.6)", 2.6);
          if (QL === 2 && G.weather === "clear")
            for (let i = 0; i < 5; i++) {
              const gx = pond[0] - pond[2] * 0.6 + hash2(pond[0], i * 3 + Math.floor(now / 800)) * pond[2] * 1.1;
              const gy = pond[1] - pond[3] * 0.5 + hash2(i * 5, pond[1]) * pond[3];
              line3([gx, gy, 0.65], [gx + 11, gy, 0.65], "rgba(255,240,196,0.8)", 2.2);
            }
          for (let i = 0; i < 12; i++) { /* reed fringe */
            const a = (i / 12) * Math.PI * 2 + pond[0] * 0.01;
            const rx = pond[0] + Math.cos(a) * (pond[2] + 6), ry = pond[1] + Math.sin(a) * (pond[3] + 5);
            line3([rx, ry, 0], [rx + Math.cos(a) * 3, ry, 13 + (i % 3) * 3], i % 2 ? "#5d7a3e" : "#6e8a46", 2);
          }
        }
      });
    }
  }
  /* ground variation patches + tufts + fences / stone lines */
  for (const pt of GROUND_DECOR.patches) {
    if (dist2(pt.x, pt.y, p.x, p.y) > 1650) continue;
    if (QL === 0 && pt.kind > 0.45) continue;
    pushGround(pt.x, pt.y, () => {
      groundEllipse(pt.x, pt.y, pt.r, pt.r * 0.55,
        DESERT
          ? (pt.kind < 0.55 ? "rgba(232,201,146,0.26)" : pt.kind < 0.82 ? "rgba(198,158,102,0.24)" : "rgba(160,124,80,0.22)")
          : (pt.kind < 0.55 ? "rgba(88,108,52,0.24)" : pt.kind < 0.82 ? "rgba(146,138,84,0.2)" : "rgba(104,86,58,0.24)"), pt.a);
      if (QL > 0) groundEllipse(pt.x - pt.r * 0.18, pt.y - pt.r * 0.1, pt.r * 0.55, pt.r * 0.3,
        DESERT ? "rgba(248,230,186,0.16)" : "rgba(172,172,110,0.13)", pt.a + 0.5);
    });
  }
  if (QL === 2) for (const tf of GROUND_DECOR.tufts) {
    if (dist2(tf.x, tf.y, p.x, p.y) > 780) continue;
    pushGround(tf.x, tf.y, () => {
      const c = DESERT
        ? (tf.k < 0.3 ? "#b8a05e" : tf.k < 0.55 ? "#8a7a44" : "#6e6a3e")
        : (tf.k < 0.12 ? "#e8e2c8" : tf.k < 0.2 ? "#d8b84a" : "#546e36");
      const swayT = Math.sin(now / 1100 + tf.x * 0.05 + tf.y * 0.03) * 1.6;
      line3([tf.x, tf.y, 0], [tf.x - 3.5 + swayT, tf.y, 9], c, 1.7);
      line3([tf.x, tf.y, 0], [tf.x + 3.5 + swayT, tf.y, 11], c, 1.7);
      line3([tf.x, tf.y, 0], [tf.x + swayT, tf.y - 2, 13.5], c, 1.7);
      line3([tf.x + 2, tf.y + 1, 0], [tf.x + 6 + swayT, tf.y + 1, 8], c, 1.5);
      line3([tf.x - 2, tf.y + 1, 0], [tf.x - 6 + swayT, tf.y + 1, 7.5], c, 1.5);
    });
  }
  for (const fc of GROUND_DECOR.fences) {
    const mx = (fc[0] + fc[2]) / 2, my = (fc[1] + fc[3]) / 2;
    if (dist2(mx, my, p.x, p.y) > 1500) continue;
    pushGround(mx, my, () => {
      const len = Math.hypot(fc[2] - fc[0], fc[3] - fc[1]);
      const posts = Math.floor(len / 52);
      for (let i = 0; i <= posts; i++) {
        const t = i / Math.max(1, posts);
        const px = fc[0] + (fc[2] - fc[0]) * t, py = fc[1] + (fc[3] - fc[1]) * t;
        line3([px, py, 0], [px, py, 21], DESERT ? "#8a7358" : "#5d4a34", 4.2);
        if (QL > 0) circle3(px, py, 21.5, 2.6, DESERT ? "#a68c6c" : "#77644a");
      }
      line3([fc[0], fc[1], 17], [fc[2], fc[3], 17], DESERT ? "#9a8266" : "#6e5840", 3);
      line3([fc[0], fc[1], 9], [fc[2], fc[3], 9], DESERT ? "#8a7358" : "#63503a", 2.6);
      if (QL === 2) { /* sagging wire between posts */
        const mx2 = (fc[0] + fc[2]) / 2, my2 = (fc[1] + fc[3]) / 2;
        line3([fc[0], fc[1], 20], [mx2, my2, 16.5], "rgba(60,58,52,0.65)", 1.3);
        line3([mx2, my2, 16.5], [fc[2], fc[3], 20], "rgba(60,58,52,0.65)", 1.3);
      }
    });
  }
  /* persistent crater scorch + expanding shockwave rings */
  for (const sc of G.scorch) {
    if (dist2(sc.x, sc.y, p.x, p.y) > 1600) continue;
    pushGround(sc.x, sc.y, () => {
      groundEllipse(sc.x, sc.y, sc.r, sc.r * 0.72, "rgba(46,38,28,0.55)", sc.a);
      groundEllipse(sc.x, sc.y, sc.r * 0.58, sc.r * 0.42, "rgba(24,20,16,0.72)", sc.a + 0.4);
      groundEllipse(sc.x, sc.y, sc.r * 0.26, sc.r * 0.2, "rgba(12,10,8,0.8)", sc.a);
    });
  }
  for (const sw of G.shockwaves) {
    const age = (now - sw.at) / 1000;
    if (age > 0.85) continue;
    pushGround(sw.x, sw.y, () => {
      const r = 24 + age * (sw.big ? 330 : 200);
      ring3(sw.x, sw.y, 3, r, "rgba(232,220,192," + (0.5 * (1 - age / 0.85)) + ")", 5);
      ring3(sw.x, sw.y, 2, r * 0.78, "rgba(160,140,105," + (0.4 * (1 - age / 0.85)) + ")", 8);
    });
  }
  for (const road of ROADS) {
    for (let i = 0; i < road.pts.length - 1; i++) {
      const a = road.pts[i], b = road.pts[i + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * (road.w / 2), ny = (dx / len) * (road.w / 2);
      pushGround((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, () => {
        poly3([[a[0]+nx*1.14,a[1]+ny*1.14,0.32],[a[0]-nx*1.14,a[1]-ny*1.14,0.32],[b[0]-nx*1.14,b[1]-ny*1.14,0.32],[b[0]+nx*1.14,b[1]+ny*1.14,0.32]],
          DESERT ? "#b89468" : "#8a7a56");
        poly3([[a[0]+nx,a[1]+ny,0.4],[a[0]-nx,a[1]-ny,0.4],[b[0]-nx,b[1]-ny,0.4],[b[0]+nx,b[1]+ny,0.4]],
          DESERT ? "#c8a878" : G.weather === "rain" ? "#8d7c5c" : "#a8946c");
        poly3([[a[0]+nx*0.34,a[1]+ny*0.34,0.48],[a[0]-nx*0.34,a[1]-ny*0.34,0.48],
               [b[0]-nx*0.34,b[1]-ny*0.34,0.48],[b[0]+nx*0.34,b[1]+ny*0.34,0.48]],
          DESERT ? "rgba(238,216,172,0.4)" : "rgba(196,178,138,0.35)"); /* worn centre */
        for (const off of [-0.46, 0.46]) { /* wheel ruts with a lit inner edge */
          line3([a[0]+nx*off, a[1]+ny*off, 0.55], [b[0]+nx*off, b[1]+ny*off, 0.55],
            DESERT ? "rgba(140,108,68,0.62)" : "rgba(84,68,44,0.58)", 6.5);
          if (QL > 0) line3([a[0]+nx*(off+0.13), a[1]+ny*(off+0.13), 0.58],
            [b[0]+nx*(off+0.13), b[1]+ny*(off+0.13), 0.58],
            DESERT ? "rgba(246,228,188,0.4)" : "rgba(214,196,156,0.36)", 2.2);
        }
        if (QL > 0) { /* edge stones + cracks + surface speckle */
          const steps = Math.max(2, Math.floor(len / 74));
          for (let si = 0; si <= steps; si++) {
            const t = si / steps;
            const ex = a[0] + dx * t, ey = a[1] + dy * t;
            const sideS = si % 2 ? 1 : -1;
            circle3(ex + nx * 1.08 * sideS, ey + ny * 1.08 * sideS, 1.6, 3.4 + hash2(ex, ey) * 3,
              DESERT ? "rgba(150,118,80,0.75)" : "rgba(122,112,96,0.75)");
            if (QL === 2 && si % 2 === 0) {
              const cxr = ex + nx * (hash2(ey, ex) - 0.5) * 1.1;
              const cyr = ey + ny * (hash2(ey, ex) - 0.5) * 1.1;
              line3([cxr - dy / len * 13, cyr + dx / len * 13, 0.62],
                    [cxr + dy / len * 9, cyr - dx / len * 9, 0.62],
                    DESERT ? "rgba(128,98,62,0.55)" : "rgba(76,64,44,0.55)", 1.8);
            }
          }
          if (DESERT) { /* wind-blown sand drift across the road */
            const t = 0.3 + hash2(a[0], b[1]) * 0.4;
            groundEllipse(a[0] + dx * t, a[1] + dy * t, road.w * 0.62, 17,
              "rgba(242,220,176,0.5)", Math.atan2(dy, dx) + 0.5);
          }
        }
        if (G.weather === "rain" && QL > 0) { /* puddle sheen with sky reflection */
          const mx2 = (a[0] + b[0]) / 2, my2 = (a[1] + b[1]) / 2;
          groundEllipse(mx2, my2, 46, 16, "rgba(150,178,198,0.5)", Math.atan2(dy, dx));
          groundEllipse(mx2 - 8, my2 - 3, 26, 8, "rgba(216,234,244,0.55)", Math.atan2(dy, dx));
          groundEllipse(a[0] + dx * 0.24, a[1] + dy * 0.24, 30, 11, "rgba(170,196,214,0.45)", Math.atan2(dy, dx));
        }
        const dashes = DESERT ? 0 : Math.floor(len / 56);
        for (let dsh = 0; dsh < dashes; dsh += 2) {
          const t0 = dsh / dashes, t1 = (dsh + 1) / dashes;
          line3([a[0]+dx*t0, a[1]+dy*t0, 0.8], [a[0]+dx*t1, a[1]+dy*t1, 0.8], "rgba(255,255,255,0.35)", 3);
        }
      });
    }
  }
  /* beach hedgehogs (Normandy only) */
  for (let x = 90; !DESERT && x < WORLD.w; x += 150) {
    const y = 225 + (x % 3) * 18;
    pushGround(x, y, () => {
      groundEllipse(x + 7, y + 6, 21, 10, "rgba(60,50,36,0.35)");
      line3([x-14,y+12,2],[x+14,y-12,17],"#4c4a44",4.6);
      line3([x+14,y+12,2],[x-14,y-12,17],"#5d5648",4.6);
      line3([x,y-16,2],[x,y+14,17],"#6b5a48",4.6);
      circle3(x, y, 15, 4.5, "#7a6248");
    });
  }
  /* zones */
  ZONES.forEach((z, i) => {
    const st = G.zoneState[i] || { owner: null, progress: 0 };
    pushGround(z.x, z.y, () => {
      const ring = [];
      for (let k = 0; k < 28; k++) {
        const a = (k / 28) * Math.PI * 2;
        ring.push([z.x + Math.cos(a) * z.r, z.y + Math.sin(a) * z.r, 0.6]);
      }
      poly3(ring, st.owner ? TEAM_COLORS[st.owner] + "40" : "rgba(242,234,210,0.20)",
        st.owner ? TEAM_COLORS[st.owner] : "rgba(242,234,210,0.85)");
      const c = project([z.x, z.y, 26]);
      if (c && c.depth < 1500) {
        const rad = clamp(15 * c.scale, 11, 26);
        g.fillStyle = "rgba(20,22,16,0.72)";
        g.beginPath(); g.arc(c.x, c.y, rad, 0, Math.PI * 2); g.fill();
        g.fillStyle = st.owner ? TEAM_COLORS[st.owner] : "#f2ead2";
        g.font = "700 " + (rad * 1.15) + "px 'Arial Narrow', sans-serif";
        g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText(z.id, c.x, c.y + 1);
        if (G.mode === "domination" && Math.abs(st.progress) > 0.02 && Math.abs(st.progress) < 1) {
          g.fillStyle = "rgba(0,0,0,0.6)";
          g.fillRect(c.x - rad, c.y + rad + 4, rad * 2, 5);
          g.fillStyle = st.progress > 0 ? TEAM_COLORS.blue : TEAM_COLORS.red;
          g.fillRect(c.x - rad, c.y + rad + 4, rad * 2 * Math.abs(st.progress), 5);
        }
      }
    });
  });
  /* extraction zones (heist) */
  if (G.mode === "heist") {
    for (const t of ["blue", "red"]) {
      const ex = extractFor(t);
      pushGround(ex.x, ex.y, () => {
        ring3(ex.x, ex.y, 1, 95, TEAM_COLORS[t], 4);
        const c = project([ex.x, ex.y, 30]);
        if (c && c.depth < 1500) {
          g.fillStyle = "rgba(20,22,16,0.75)";
          const label = t === G.team ? "EXTRACT HERE" : "ENEMY EXTRACT";
          g.font = "700 13px system-ui, sans-serif";
          const w = g.measureText(label).width + 16;
          g.beginPath(); g.roundRect(c.x - w / 2, c.y - 11, w, 22, 6); g.fill();
          g.fillStyle = "#ffd76a"; g.textAlign = "center"; g.textBaseline = "middle";
          g.fillText(label, c.x, c.y + 1);
        }
      });
    }
  }
  /* shrink ring */
  if (G.mode === "lts") {
    pushGround(G.shrink.cx, G.shrink.cy, () => {
      ring3(G.shrink.cx, G.shrink.cy, 6, G.shrink.r, "rgba(255,90,60,0.95)", 5);
      ring3(G.shrink.cx, G.shrink.cy, 40, G.shrink.r, "rgba(255,90,60,0.35)", 3);
    });
  }
  /* artillery warnings */
  for (const a of G.artillery) {
    pushGround(a.x, a.y, () => {
      const pulse = 0.55 + 0.45 * Math.sin(now / 110);
      ring3(a.x, a.y, 1.5, a.r, "rgba(255,60,40," + pulse + ")", 4);
      circle3(a.x, a.y, 2, 10, "rgba(255,60,40,0.8)");
    });
  }
  /* track marks */
  for (const m of G.trackMarks) {
    pushGround(m.x, m.y, () => {
      const ca = Math.cos(m.angle), sa = Math.sin(m.angle);
      for (const off of [-15, 15]) {
        const ox = -sa * off, oy = ca * off;
        poly3([
          [m.x+ox-ca*16, m.y+oy-sa*16, 0.5], [m.x+ox+ca*16, m.y+oy+sa*16, 0.5],
          [m.x+ox+ca*16-sa*7, m.y+oy+sa*16+ca*7, 0.5], [m.x+ox-ca*16-sa*7, m.y+oy-sa*16+ca*7, 0.5],
        ], "rgba(52,44,30," + (0.32 * m.life) + ")");
      }
    });
  }
  /* mines (own team + spotted enemy) */
  for (const m of G.mines) {
    const own = MP.active && !MP.settings.teams ? m.ownerId === MP.myId : m.team === G.team;
    if (!own && dist2(p.x, p.y, m.x, m.y) > 330) continue;
    pushGround(m.x, m.y, () => {
      circle3(m.x, m.y, 3, 11, own ? "#3f5a2e" : "#5a3a2e");
      circle3(m.x, m.y, 6, 4, own ? "#7fbf3f" : "#e05545");
    });
  }
  groundItems.sort((a, b) => b.depth - a.depth);
  for (const it of groundItems) it.draw();

  /* raised boxes with a procedural material: soft layered sun shadow,
     ambient-occlusion skirt at the base, warm sun / cool shade faces,
     masonry courses, staggered joints and weather speckle (opts) */
  const box = (x, y, w, h, height, top, side, sideDark, opts) => {
    opts = opts || {};
    const cxB = x + w / 2, cyB = y + h / 2;
    const distB = Math.hypot(cxB - p.x, cyB - p.y);
    if (height > 10) { /* soft shadow cast south-east, penumbra layers */
      const so = Math.min(46, height * (DESERT ? 0.34 : 0.48));
      const layers = QL === 2 ? 3 : QL === 1 ? 2 : 1;
      const shadowCol = DESERT ? "rgba(96,68,40," : "rgba(26,32,18,";
      for (let li = layers - 1; li >= 0; li--) {
        const ex = li * 9, ox = so + li * 7, oy = so * 0.6 + li * 5;
        poly3([[x+ox-ex,y+oy-ex*0.6,0.4],[x+w+ox+ex,y+oy-ex*0.6,0.4],
               [x+w+ox+ex,y+h+oy+ex*0.6,0.4],[x+ox-ex,y+h+oy+ex*0.6,0.4]],
          shadowCol + (li === 0 ? 0.3 : 0.13) + ")");
      }
      /* contact AO: dark skirt hugging the footprint */
      if (QL > 0) {
        const ao = 7;
        poly3([[x-ao,y-ao,0.42],[x+w+ao,y-ao,0.42],[x+w+ao,y+h+ao,0.42],[x-ao,y+h+ao,0.42]],
          DESERT ? "rgba(110,82,50,0.28)" : "rgba(24,30,16,0.3)");
      }
    }
    const corners = [[x,y,0],[x+w,y,0],[x+w,y+h,0],[x,y+h,0]];
    const faceShade = [1.05, 0.78, 0.94, 1.12]; /* N E S W vs west-northwest sun */
    const faces = [];
    for (let i = 0; i < 4; i++) {
      const a = corners[i], b = corners[(i + 1) % 4];
      const base = i % 2 === 0 ? side : sideDark;
      faces.push({
        depth: depthOf((a[0]+b[0])/2, (a[1]+b[1])/2, height / 2),
        draw: () => poly3([a, b, [b[0],b[1],height], [a[0],a[1],height]], faceTint(base, faceShade[i])),
      });
    }
    faces.sort((a, b) => b.depth - a.depth);
    for (const fc of faces) fc.draw();
    poly3(corners.map((c) => [c[0], c[1], height]), faceTint(top, 1.14));
    if (QL === 0 || distB > 1750) return;
    const normals = [[0,-1],[1,0],[0,1],[-1,0]];
    const courseCol = opts.courseCol || "rgba(40,36,28,0.34)";
    if (opts.course && height > opts.course * 1.4) { /* horizontal masonry / strata courses */
      for (let i = 0; i < 4; i++) {
        const a = corners[i], b = corners[(i + 1) % 4], nrm = normals[i];
        for (let z = opts.course; z < height - 3; z += opts.course) {
          line3([a[0]+nrm[0]*0.7, a[1]+nrm[1]*0.7, z], [b[0]+nrm[0]*0.7, b[1]+nrm[1]*0.7, z],
            courseCol, 1.7);
        }
      }
    }
    if (QL === 2 && opts.vert && distB < 1250) { /* staggered vertical joints, S + E faces */
      for (const i of [1, 2]) {
        const a = corners[i], b = corners[(i + 1) % 4], nrm = normals[i];
        const flen = Math.hypot(b[0]-a[0], b[1]-a[1]);
        const stepZ = opts.course || height;
        for (let z0 = 0, row = 0; z0 < height - 2; z0 += stepZ, row++) {
          const off = (row % 2) * opts.vert * 0.5;
          for (let d = opts.vert * 0.6 + off; d < flen - 4; d += opts.vert) {
            const t = d / flen;
            const px = a[0] + (b[0]-a[0]) * t + nrm[0] * 0.7;
            const py = a[1] + (b[1]-a[1]) * t + nrm[1] * 0.7;
            line3([px, py, z0 + 1.5], [px, py, Math.min(height - 1.5, z0 + stepZ - 1.5)],
              courseCol, 1.5);
          }
        }
      }
    }
    if (QL === 2 && opts.speckle && distB < 1100) { /* weather speckle: stains, chips, dust */
      const n = Math.min(26, opts.speckle);
      for (let i = 0; i < n; i++) {
        const hx = hash2(x + i * 13.7, y + i * 7.1), hy = hash2(y + i * 11.3, x + i * 5.9);
        const onTop = i % 3 === 0;
        const px = x + 3 + hx * Math.max(4, w - 6);
        if (onTop) {
          circle3(px, y + 3 + hy * Math.max(4, h - 6), height + 0.7, 2.6 + hx * 4.5,
            opts.speckleCol || "rgba(52,46,36,0.3)");
        } else {
          circle3(px, y + h + 0.8, 3 + hy * Math.max(4, height - 7), 2.4 + hy * 4,
            opts.speckleCol || "rgba(52,46,36,0.3)");
        }
      }
    }
    if (opts.topLines && QL > 0 && distB < 1400) { /* roof / slab seams across the top */
      for (let d = opts.topLines; d < w - 4; d += opts.topLines)
        line3([x + d, y + 2, height + 0.6], [x + d, y + h - 2, height + 0.6], courseCol, 1.6);
    }
  };
  const OB_H = { house:95, bunker:52, hedge:46, wall:21, ruin:58, haystack:46, wreck:34, sandbag:22, stonewall:34, crater:0, trench:0,
    sandstone:78, rock:88, tower:118, fueltank:64, pipeline:26, warehouse:72, dune:0 };
  OBSTACLES.forEach((o, oi) => {
    const flat = o.kind === "crater" || o.kind === "trench" || o.kind === "dune";
    pushItem(o.x + o.w / 2, o.y + o.h / 2, 20, () => {
      const hpFrac = clamp((G.obstacleHp[oi] == null ? OBSTACLE_HP[o.kind] : G.obstacleHp[oi]) / OBSTACLE_HP[o.kind], 0, 1);
      if (G.destroyedObstacles.has(oi)) {
        box(o.x + 4, o.y + 4, Math.max(8, o.w - 8), Math.max(8, o.h - 8), 7, "#4c463c", "#3a352c", "#2e2a22", { speckle: 16 });
        circle3(o.x + o.w * 0.3, o.y + o.h / 2, 9, 13, "#5a5348");
        circle3(o.x + o.w * 0.7, o.y + o.h / 2, 8, 10, "#443e34");
        if (QL > 0) {
          line3([o.x + o.w * 0.2, o.y + o.h * 0.3, 8], [o.x + o.w * 0.55, o.y + o.h * 0.7, 20], "#3a2e22", 4);
          line3([o.x + o.w * 0.75, o.y + o.h * 0.25, 8], [o.x + o.w * 0.45, o.y + o.h * 0.65, 16], "#443628", 3.4);
          const ph = (now / 3200 + oi * 0.23) % 1;
          circle3(o.x + o.w / 2 + ph * 18, o.y + o.h / 2, 16 + ph * 44, 6 + ph * 12,
            "rgba(80,76,70," + (0.34 * (1 - ph)) + ")");
        }
        return;
      }
      if (o.kind === "hedge") {
        box(o.x, o.y, o.w, o.h, 26, "#3d5629", "#2f4522", "#24381b", { speckle: 18, speckleCol: "rgba(18,30,14,0.45)" });
        const horiz = o.w >= o.h, len = horiz ? o.w : o.h;
        const step = QL === 2 ? 19 : QL === 1 ? 26 : 34;
        for (let d = 10, k = 0; d < len; d += step, k++) {
          const jx = (hash2(o.x + d, o.y) - 0.5) * 9, jy = (hash2(o.y, o.x + d) - 0.5) * 9;
          const hx = (horiz ? o.x + d : o.x + o.w / 2) + jx;
          const hy = (horiz ? o.y + o.h / 2 : o.y + d) + jy;
          const rr = 14.5 + hash2(d, o.x + o.y) * 5;
          circle3(hx + 4, hy + 4, 26, rr, "#2c4420");           /* shadowed underlayer */
          circle3(hx, hy, 33, rr * 0.94, "#3c5a2a");
          circle3(hx - 4, hy - 3, 41, rr * 0.72, "#4e7034");
          if (QL > 0) circle3(hx - 7, hy - 5, 48, rr * 0.46, "#688c44"); /* sunlit crown */
          if (QL === 2) {
            circle3(hx + rr * 0.4, hy + 3, 38, rr * 0.34, "#44642e");
            if (k % 5 === 2) circle3(hx + 6, hy + 4, 43, 2.6, "#a83a30"); /* berries */
            if (k % 4 === 0) line3([hx, hy, 20], [hx + 7, hy + 5, 44], "#4a3a26", 2); /* twig */
          }
        }
      } else if (o.kind === "wall") {
        box(o.x, o.y, o.w, o.h, 21, DESERT ? "#c4b498" : "#a4a49a", DESERT ? "#a49478" : "#82827a", DESERT ? "#8a7c62" : "#6c6c62", { course: 7, vert: 46, speckle: 14 });
        if (QL > 0) {
          for (let px = o.x + 44; px < o.x + o.w - 8; px += 88) {
            line3([px, o.y + o.h + 0.6, 2], [px, o.y + o.h + 0.6, 20], "rgba(70,70,62,0.65)", 2);
          }
          for (let px = o.x + 30; px < o.x + o.w - 20; px += 150) {
            line3([px, o.y + o.h + 0.7, 18], [px + 13, o.y + o.h + 0.7, 9], "rgba(58,58,50,0.7)", 1.7);
            line3([px + 13, o.y + o.h + 0.7, 9], [px + 6, o.y + o.h + 0.7, 2], "rgba(58,58,50,0.7)", 1.7);
            circle3(px + 40, o.y + o.h + 1, 4, 7, "rgba(84,104,58,0.55)");
          }
          line3([o.x + 2, o.y + 2, 22], [o.x + o.w - 2, o.y + 2, 22], "rgba(240,240,228,0.5)", 2.4);
          for (let px = o.x + 16; px < o.x + o.w - 6; px += 32)
            circle3(px, o.y + o.h / 2, 22.5, 6.5, (px / 32) % 2 ? "rgba(210,208,196,0.75)" : "rgba(178,176,164,0.75)");
          if (!DESERT) for (let px = o.x + 60; px < o.x + o.w - 20; px += 170)
            poly3([[px,o.y+o.h+0.8,19],[px+16,o.y+o.h+0.8,19],[px+12,o.y+o.h+0.8,3],[px+3,o.y+o.h+0.8,3]],
              "rgba(74,96,54,0.5)"); /* moss stain */
        }
      } else if (o.kind === "bunker") {
        box(o.x, o.y, o.w, o.h, 44, DESERT ? "#c9b088" : "#8b8b81", DESERT ? "#a8906a" : "#6f6f65", DESERT ? "#8f7856" : "#595950", { course: 11, vert: 33, speckle: 18 });
        box(o.x - 5, o.y - 5, o.w + 10, o.h + 10, 50, DESERT ? "#bda37c" : "#7d7d73", DESERT ? "#9c8460" : "#62625a", DESERT ? "#826c4e" : "#4f4f47", { topLines: 19, speckle: 12 });
        poly3([[o.x+o.w/2-19,o.y+o.h+5.6,25],[o.x+o.w/2+19,o.y+o.h+5.6,25],
               [o.x+o.w/2+19,o.y+o.h+5.6,36],[o.x+o.w/2-19,o.y+o.h+5.6,36]], "#141410");
        poly3([[o.x+o.w/2-19,o.y+o.h+5.7,36],[o.x+o.w/2+19,o.y+o.h+5.7,36],
               [o.x+o.w/2+19,o.y+o.h+5.7,39],[o.x+o.w/2-19,o.y+o.h+5.7,39]], "#9c9c90");
        if (QL > 0) {
          for (let i = 0; i < 6; i++) circle3(o.x + 8 + i * 11, o.y + o.h + 9, 6, 6.5, i % 2 ? "#8a7a58" : "#7a6c4e");
          circle3(o.x + 16, o.y + 12, 52, 11, "rgba(74,92,52,0.6)");
          circle3(o.x + o.w - 14, o.y + o.h - 8, 52, 9, "rgba(74,92,52,0.55)");
          line3([o.x + 10, o.y + o.h + 5.8, 42], [o.x + 22, o.y + o.h + 5.8, 28], "rgba(52,52,46,0.75)", 1.8);
          line3([o.x + 22, o.y + o.h + 5.8, 28], [o.x + 16, o.y + o.h + 5.8, 14], "rgba(52,52,46,0.75)", 1.8);
          if (QL === 2) { /* camouflage netting draped on the roof edge */
            for (let i = 0; i < 5; i++) {
              const nx = o.x + 6 + i * (o.w - 8) / 4;
              circle3(nx, o.y + o.h + 3, 47 - (i % 2) * 5, 8.5, i % 2 ? "rgba(84,102,56,0.75)" : "rgba(66,84,46,0.75)");
            }
            poly3([[o.x+o.w-16,o.y+o.h+5.9,44],[o.x+o.w-6,o.y+o.h+5.9,44],
                   [o.x+o.w-9,o.y+o.h+5.9,16],[o.x+o.w-14,o.y+o.h+5.9,16]],
              "rgba(58,58,50,0.45)"); /* rain stain */
          }
        }
      } else if (o.kind === "crater") {
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        groundEllipse(cx, cy, o.w * 0.58, o.h * 0.58, DESERT ? "#a8845c" : "#5a4a34");
        groundEllipse(cx, cy, o.w * 0.46, o.h * 0.46, DESERT ? "#8a6c48" : "#463826");
        groundEllipse(cx, cy, o.w * 0.32, o.h * 0.32, DESERT ? "#6e5638" : "#332818");
        if (QL > 0) {
          for (let i = 0; i < 7; i++) {
            const a = i * 0.9 + oi;
            circle3(cx + Math.cos(a) * o.w * 0.5, cy + Math.sin(a) * o.h * 0.5, 4, 6 + (i % 3) * 2.4, "#6a583e");
          }
          groundEllipse(cx + 6, cy + 4, o.w * 0.2, o.h * 0.16, "rgba(70,84,74,0.55)");
          groundEllipse(cx - o.w * 0.3, cy - o.h * 0.34, o.w * 0.34, o.h * 0.16,
            DESERT ? "rgba(246,226,178,0.5)" : "rgba(150,132,96,0.45)"); /* sunlit rim */
          groundEllipse(cx + o.w * 0.28, cy + o.h * 0.3, o.w * 0.3, o.h * 0.14,
            "rgba(28,22,16,0.4)"); /* shadowed rim */
          if (!DESERT && QL === 2) { /* rain puddle in the pit */
            groundEllipse(cx - 4, cy + 2, o.w * 0.16, o.h * 0.12, "rgba(150,178,196,0.55)");
            line3([cx - o.w * 0.1, cy, 1], [cx + o.w * 0.04, cy + 2, 1], "rgba(230,242,248,0.7)", 2);
          }
        }
      } else if (o.kind === "trench") {
        const horiz = o.w >= o.h;
        box(o.x, o.y, o.w, o.h, 5, DESERT ? "#9a7a52" : "#4a3a26", DESERT ? "#826444" : "#3c2f1e", DESERT ? "#6e5638" : "#332818", { speckle: 16, speckleCol: "rgba(30,22,14,0.4)" });
        if (QL > 0) {
          const len = horiz ? o.w : o.h;
          for (let d = 8; d < len - 4; d += 22) {
            const px = horiz ? o.x + d : o.x + o.w / 2, py = horiz ? o.y + o.h / 2 : o.y + d;
            line3([px - (horiz ? 0 : 11), py - (horiz ? 11 : 0), 7],
                  [px + (horiz ? 0 : 11), py + (horiz ? 11 : 0), 7], "#6e5840", 3.4);
          }
          /* sandbag lip along the front edge */
          for (let d = 10; d < len; d += 20) {
            const px = horiz ? o.x + d : o.x + 3, py = horiz ? o.y + 3 : o.y + d;
            circle3(px, py, 9, 7.5, (d / 20) % 2 ? "#8a7a58" : "#7a6c4e");
            if (QL === 2) circle3(px - 2, py - 1, 12.5, 4.4, "#a08c64");
          }
          if (QL === 2) for (let d = 16; d < len - 6; d += 34) { /* revetment posts */
            const px = horiz ? o.x + d : o.x + o.w - 4, py = horiz ? o.y + o.h - 4 : o.y + d;
            line3([px, py, 0], [px, py, 13], "#5d4a34", 3.4);
          }
        }
      } else if (o.kind === "sandbag") {
        box(o.x, o.y, o.w, o.h, 17, "#8a7a58", "#75664a", "#64563e", { course: 6, vert: 17, courseCol: "rgba(52,44,30,0.5)" });
        const horiz = o.w >= o.h, len = horiz ? o.w : o.h;
        for (let d = 9; d < len; d += 17) {
          const px = horiz ? o.x + d : o.x + o.w / 2, py = horiz ? o.y + o.h / 2 : o.y + d;
          circle3(px + 3, py + 3, 16, 9, "#6e5f44");
          circle3(px, py, 20, 9.5, (d / 17) % 2 ? "#97855f" : "#847252");
          if (QL > 0) circle3(px - 3, py - 2, 25, 6, "#b09c72");
          if (QL === 2) line3([px - 5, py + (horiz ? 7 : 0), 22], [px + 5, py + (horiz ? 7 : 0), 22],
            "rgba(70,60,42,0.55)", 1.6); /* bag seam */
        }
      } else if (o.kind === "stonewall") {
        box(o.x, o.y, o.w, o.h, 30, DESERT ? "#b89c72" : "#9a968c", DESERT ? "#9c825e" : "#7e7a70", DESERT ? "#826c4e" : "#6a665c", { course: 10, vert: 24, speckle: 16 });
        if (QL > 0) {
          const horiz = o.w >= o.h, len = horiz ? o.w : o.h;
          for (let d = 14; d < len - 6; d += 26) {
            const px = horiz ? o.x + d : o.x + o.w / 2, py = horiz ? o.y + o.h / 2 : o.y + d;
            circle3(px, py, 32, 8, (d / 26) % 2 ? "#a8a49a" : "#8f8b81");
            line3([px, py + (horiz ? o.h / 2 + 0.6 : 0), 4], [px, py + (horiz ? o.h / 2 + 0.6 : 0), 26],
              "rgba(70,66,58,0.6)", 1.8);
          }
          circle3(o.x + o.w * 0.3, o.y + o.h / 2, 34, 7, "rgba(84,104,58,0.6)");
          if (QL === 2 && !DESERT) for (let d = 22; d < len - 8; d += 44) {
            const px = horiz ? o.x + d : o.x + o.w / 2, py = horiz ? o.y + o.h + 1 : o.y + d;
            poly3([[px-7,py,26],[px+7,py,26],[px+5,py,8],[px-5,py,8]], "rgba(76,98,56,0.45)");
          }
        }
      } else if (o.kind === "ruin") {
        /* two broken walls meeting at a corner + rubble */
        box(o.x, o.y, o.w, 16, 54, DESERT ? "#d8bc8c" : "#b8a888", DESERT ? "#c0a474" : "#a08d6c", DESERT ? "#a88c5e" : "#8a795c", { course: 9, vert: 20, speckle: 18 });
        box(o.x, o.y, 16, o.h, 44, DESERT ? "#d0b484" : "#b0a07e", DESERT ? "#b89c6a" : "#97835f", DESERT ? "#9c8458" : "#7f6f50", { course: 9, vert: 20, speckle: 14 });
        box(o.x + o.w - 34, o.y + o.h - 14, 34, 14, 26, DESERT ? "#c8ac7a" : "#a8946c", DESERT ? "#ae9464" : "#8a795c", DESERT ? "#947c52" : "#75664a", { course: 9, vert: 17 });
        if (QL > 0) {
          poly3([[o.x+24,o.y+16.6,30],[o.x+40,o.y+16.6,30],[o.x+40,o.y+16.6,46],[o.x+24,o.y+16.6,46]], "#2c2620");
          line3([o.x + 52, o.y + 16.7, 52], [o.x + 62, o.y + 16.7, 34], "rgba(40,34,28,0.8)", 2);
          line3([o.x + 62, o.y + 16.7, 34], [o.x + 56, o.y + 16.7, 18], "rgba(40,34,28,0.8)", 2);
          for (let i = 0; i < 5; i++) {
            circle3(o.x + 26 + i * 13, o.y + o.h - 12 - (i % 2) * 9, 6, 8 - (i % 3), i % 2 ? "#8a7a62" : "#6e5f4a");
          }
          line3([o.x + o.w - 8, o.y + 10, 6], [o.x + o.w - 26, o.y + 30, 30], "#4c3a26", 4);
          if (QL === 2) {
            for (let i = 0; i < 3; i++) /* charred beam ends on the broken wall */
              line3([o.x + 18 + i * 24, o.y + 8, 52], [o.x + 24 + i * 24, o.y + 22, 40], "#33261a", 3.6);
            for (let i = 0; i < 6; i++) /* brick spill */
              circle3(o.x + 22 + hash2(oi, i * 3) * (o.w - 40), o.y + o.h - 8 - hash2(i, oi) * 14,
                4.5, 4 + hash2(i * 7, oi) * 3, i % 2 ? "#9c5a44" : "#8a4f3a");
            if (!DESERT) for (let i = 0; i < 4; i++) /* ivy climbing the corner */
              circle3(o.x + 6 + (i % 2) * 7, o.y + 17.5, 12 + i * 10, 5.6, i % 2 ? "rgba(66,94,44,0.66)" : "rgba(52,78,36,0.66)");
          }
        }
      } else if (o.kind === "haystack") {
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        if (QL > 0) groundEllipse(cx + 12, cy + 9, 34, 19, "rgba(30,34,20,0.3)");
        circle3(cx, cy, 12, 27, "#a8893e");
        circle3(cx, cy, 24, 22, "#c0a04c");
        circle3(cx - 3, cy - 3, 36, 16, "#d2b25e");
        circle3(cx - 4, cy - 4, 46, 9.5, "#e2c472");
        if (QL > 0) for (let i = 0; i < 10; i++) {
          const a = i * 0.63 + oi;
          line3([cx + Math.cos(a) * 7, cy + Math.sin(a) * 7, 42],
                [cx + Math.cos(a) * 26, cy + Math.sin(a) * 26, 9],
                i % 2 ? "rgba(140,110,44,0.65)" : "rgba(238,214,150,0.55)", 2);
        }
        if (QL === 2) ring3(cx, cy, 24, 21.5, "rgba(110,88,40,0.6)", 2); /* binding rope */
      } else if (o.kind === "wreck") {
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        box(o.x + 4, o.y + 4, o.w - 8, o.h - 8, 19, "#3f3f3a", "#33332e", "#282824", { speckle: 20, speckleCol: "rgba(140,84,44,0.5)" });
        box(cx - 17, cy - 13, 34, 26, 30, "#45453f", "#383832", "#2c2c28", { speckle: 14, speckleCol: "rgba(140,84,44,0.55)" });
        line3([cx + 12, cy, 27], [cx + 44, cy + 13, 14], "#26261f", 5);
        if (QL > 0) {
          circle3(cx - 24, cy, 23, 10, "rgba(24,22,20,0.75)");
          circle3(cx + 20, cy - 6, 24, 7, "rgba(120,70,40,0.55)");
          const ph = (now / 3600 + oi * 0.31) % 1;
          circle3(cx + ph * 16, cy, 34 + ph * 40, 5 + ph * 10, "rgba(70,66,60," + (0.3 * (1 - ph)) + ")");
          if (QL === 2) {
            for (let i = 0; i < 7; i++) { /* thrown track links beside the hull */
              const tx = o.x + 8 + i * 11;
              line3([tx, o.y + o.h + 7, 3], [tx + 8, o.y + o.h + 10, 3], "#2c2c28", 3.6);
            }
            poly3([[cx-30,o.y+o.h-3,18],[cx-18,o.y+o.h-3,18],[cx-21,o.y+o.h-3,4],[cx-27,o.y+o.h-3,4]],
              "rgba(150,88,48,0.55)"); /* rust weep */
            circle3(cx - 6, cy - 4, 32.5, 6.5, "#1e1e1a"); /* open hatch */
            circle3(cx + 26, cy + 10, 21, 5.5, "rgba(120,70,40,0.6)");
          }
        }
      } else if (o.kind === "dune") {
        /* rolling sand mound: layered ellipses + sunlit crest (drive over it) */
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        groundEllipse(cx + 14, cy + 10, o.w * 0.56, o.h * 0.58, "rgba(168,130,84,0.55)");
        groundEllipse(cx, cy, o.w * 0.54, o.h * 0.56, "#e6c68e");
        groundEllipse(cx - o.w * 0.06, cy - o.h * 0.08, o.w * 0.4, o.h * 0.42, "#eccd97");
        groundEllipse(cx - o.w * 0.1, cy - o.h * 0.14, o.w * 0.26, o.h * 0.28, "#f2d8a4");
        if (QL > 0) {
          const crest = [];
          for (let k = 0; k <= 8; k++) {
            const t = k / 8;
            crest.push([o.x + o.w * (0.14 + t * 0.72),
              cy - o.h * 0.16 + Math.sin(t * Math.PI * 1.6 + oi) * o.h * 0.1, 1.2]);
          }
          for (let i = 0; i < crest.length - 1; i++)
            line3(crest[i], crest[i + 1], "rgba(255,240,200,0.75)", 3.2);
          groundEllipse(cx + o.w * 0.16, cy + o.h * 0.2, o.w * 0.34, o.h * 0.3,
            "rgba(196,152,96,0.55)"); /* slip-face shadow */
          for (let i = 0; i < 6; i++) {
            const gx = o.x + o.w * (0.18 + i * 0.13), gy = cy + o.h * (0.1 + (i % 3) * 0.13);
            line3([gx, gy, 0.8], [gx + 30, gy + 7, 0.8], "rgba(178,140,84,0.5)", 2.6);
            if (QL === 2) line3([gx, gy - 9, 0.85], [gx + 24, gy - 3, 0.85], "rgba(250,234,196,0.55)", 2.2);
          }
          if (QL === 2) for (let i = 0; i < 3; i++) { /* dry grass on the crest */
            const gx = cx - o.w * 0.2 + i * o.w * 0.18, gy = cy - o.h * 0.12;
            line3([gx, gy, 1], [gx - 3, gy, 11], "#a89458", 1.8);
            line3([gx, gy, 1], [gx + 3, gy, 13], "#b8a05e", 1.8);
          }
        }
      } else if (o.kind === "rock") {
        /* canyon / mountain rock mass with strata + ledge plateau */
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        const seedR = ((oi * 53) % 17) / 17; /* per-rock variation */
        const tall = o.ledge ? 52 : 70 + seedR * 26;
        const shX = (seedR - 0.5) * o.w * 0.16;
        box(o.x + 3, o.y + 3, o.w - 6, o.h - 6, tall * 0.55, "#a8845e", "#8a6c4a", "#70563a", { course: 15, speckle: 18, courseCol: "rgba(84,60,38,0.5)" });
        box(o.x + o.w * 0.1 + shX, o.y + o.h * 0.12, o.w * 0.8, o.h * 0.76, tall * 0.82, "#b89468", "#96754e", "#7c6040", { course: 16, speckle: 16, courseCol: "rgba(84,60,38,0.5)" });
        box(o.x + o.w * 0.22 - shX, o.y + o.h * 0.24, o.w * 0.56, o.h * 0.52, tall, "#c4a071", "#a07a52", "#866644", { course: 17, speckle: 14, courseCol: "rgba(84,60,38,0.48)" });
        if (QL > 0) { /* sun facet + shadow facet on the front face */
          poly3([[o.x + 6, o.y + o.h + 0.6, 4],
                 [o.x + o.w * (0.34 + seedR * 0.2), o.y + o.h + 0.6, tall * 0.8],
                 [o.x + o.w * 0.12, o.y + o.h + 0.6, tall * 0.52]],
                "rgba(216,182,130,0.5)");
          poly3([[o.x + o.w - 6, o.y + o.h + 0.6, 4],
                 [o.x + o.w * (0.62 + seedR * 0.16), o.y + o.h + 0.6, tall * 0.72],
                 [o.x + o.w * 0.88, o.y + o.h + 0.6, tall * 0.4]],
                "rgba(96,72,46,0.42)");
        }
        if (QL > 0) {
          for (let i = 0; i < 3; i++) {
            const yy = o.y + o.h + 1, zz = 16 + i * (tall * 0.26);
            line3([o.x + 8, yy, zz], [o.x + o.w - 8, yy, zz + 4], "rgba(90,66,42,0.55)", 2.4);
          }
          circle3(cx - o.w * 0.28, cy, tall + 4, Math.min(17, o.w * 0.12), "#cdaa7a");
          circle3(cx + o.w * 0.24, cy + 4, tall + 2, Math.min(13, o.w * 0.09), "#b89468");
          if (QL === 2) {
            for (let i = 0; i < 8; i++) { /* scree apron */
              const sx2 = o.x + 10 + hash2(oi * 3, i * 7) * (o.w - 20);
              circle3(sx2, o.y + o.h + 6 + hash2(i, oi) * 12, 3.5, 4 + hash2(i * 3, oi) * 5,
                i % 2 ? "#a8845e" : "#8a6c4a");
            }
            const crx = o.x + o.w * (0.3 + seedR * 0.35); /* vertical crack */
            line3([crx, o.y + o.h + 1.2, tall * 0.78], [crx + 9, o.y + o.h + 1.2, tall * 0.45], "rgba(70,50,32,0.7)", 2.2);
            line3([crx + 9, o.y + o.h + 1.2, tall * 0.45], [crx + 2, o.y + o.h + 1.2, tall * 0.16], "rgba(70,50,32,0.7)", 2.2);
            line3([o.x + o.w * 0.24 - shX, o.y + o.h * 0.26, tall + 1],
                  [o.x + o.w * 0.76 - shX, o.y + o.h * 0.26, tall + 1], "rgba(250,232,196,0.65)", 2.6);
          }
          if (o.ledge) { /* sandbagged firing ledge on the plateau edge */
            for (let d = 12; d < o.w - 8; d += 19)
              circle3(o.x + d, o.y + o.h - 8, tall + 7, 8, (d / 19) % 2 ? "#97855f" : "#847252");
          }
        }
      } else if (o.kind === "sandstone") {
        /* flat-roof desert building with parapet, dome on some, awning */
        box(o.x, o.y, o.w, o.h, 62, "#e0c294", "#c8a878", "#ae9064", { course: 13, vert: 26, speckle: 18, courseCol: "rgba(122,92,58,0.45)" });
        box(o.x - 4, o.y - 4, o.w + 8, o.h + 8, 68, "#d8ba8a", "#bfa070", "#a5855c", { topLines: 22, speckle: 10, courseCol: "rgba(122,92,58,0.4)" });
        if (oi % 3 === 0) {
          circle3(o.x + o.w / 2, o.y + o.h / 2, 71, Math.min(o.w, o.h) * 0.37, "#e8cca0");
          circle3(o.x + o.w / 2, o.y + o.h / 2, 77, Math.min(o.w, o.h) * 0.27, "#eed2a6");
          circle3(o.x + o.w / 2, o.y + o.h / 2, 82, Math.min(o.w, o.h) * 0.15, "#f0d8ae");
          line3([o.x + o.w / 2, o.y + o.h / 2, 84], [o.x + o.w / 2, o.y + o.h / 2, 95], "#8a6c44", 2.6);
        }
        const wins = Math.max(2, Math.floor(o.w / 34));
        for (let i = 0; i < wins; i++) {
          const wx = o.x + 15 + i * ((o.w - 30) / Math.max(1, wins - 1));
          poly3([[wx-6,o.y+o.h+0.5,34],[wx+6,o.y+o.h+0.5,34],[wx+6,o.y+o.h+0.5,52],[wx-6,o.y+o.h+0.5,52]],
            (oi + i) % 3 === 0 && hpFrac > 0.4 ? "#e8b45e" : "#3a3428");
          if (QL > 0) poly3([[wx-9,o.y+o.h+1,54],[wx+9,o.y+o.h+1,54],[wx+11,o.y+o.h+13,46],[wx-11,o.y+o.h+13,46]],
            i % 2 ? "#9c4a38" : "#7a6a4a");
        }
        poly3([[o.x+o.w/2-8,o.y+o.h+0.5,0],[o.x+o.w/2+8,o.y+o.h+0.5,0],
               [o.x+o.w/2+8,o.y+o.h+0.5,30],[o.x+o.w/2-8,o.y+o.h+0.5,30]], "#5a4632");
        if (QL > 0) {
          for (let d = 14; d < o.w - 6; d += 26)
            line3([o.x + d, o.y + o.h + 0.6, 8], [o.x + d, o.y + o.h + 0.6, 60], "rgba(150,118,78,0.45)", 1.8);
          circle3(o.x + o.w - 12, o.y + 12, 70, 9, "rgba(196,158,102,0.7)");
          if (QL === 2) {
            for (let i = 0; i < 3; i++) { /* sun-bleached weathering streaks */
              const wx2 = o.x + 12 + hash2(oi, i * 9) * (o.w - 24);
              poly3([[wx2,o.y+o.h+0.9,58],[wx2+9,o.y+o.h+0.9,58],[wx2+7,o.y+o.h+0.9,14],[wx2+2,o.y+o.h+0.9,14]],
                "rgba(240,222,188,0.4)");
            }
            for (let d = -5; d <= 5; d += 5) /* door planks */
              line3([o.x + o.w / 2 + d, o.y + o.h + 0.9, 2], [o.x + o.w / 2 + d, o.y + o.h + 0.9, 28],
                "rgba(40,30,20,0.6)", 1.6);
            circle3(o.x + 12, o.y + o.h + 8, 7, 6, "#a85a3c"); /* clay pots */
            circle3(o.x + o.w - 13, o.y + o.h + 8, 6, 5, "#96503a");
          }
        }
        if (hpFrac < 0.6) circle3(o.x + o.w * 0.7, o.y + o.h + 1, 42, 13, "rgba(40,32,24,0.5)");
      } else if (o.kind === "warehouse") {
        box(o.x, o.y, o.w, o.h, 52, "#a89a84", "#8a7c66", "#71634f", { vert: 12, speckle: 20, speckleCol: "rgba(138,84,48,0.45)", courseCol: "rgba(70,60,46,0.45)" });
        const whSouth = { pts: [[o.x-5,o.y+o.h+4,52],[o.x+o.w+5,o.y+o.h+4,52],[o.x+o.w-10,o.y+o.h/2,72],[o.x+10,o.y+o.h/2,72]], fill: "#7d7264" };
        const whNorth = { pts: [[o.x+o.w+5,o.y-4,52],[o.x-5,o.y-4,52],[o.x+10,o.y+o.h/2,72],[o.x+o.w-10,o.y+o.h/2,72]], fill: "#8d8272" };
        const whParts = [whSouth, whNorth];
        for (const rp of whParts)
          rp.depth = depthOf(rp.pts.reduce((a2, q) => a2 + q[0], 0) / 4,
                             rp.pts.reduce((a2, q) => a2 + q[1], 0) / 4, 62);
        whParts.sort((a2, b2) => b2.depth - a2.depth);
        for (const rp of whParts) poly3(rp.pts, rp.fill);
        if (QL > 0) for (let d = 16; d < o.w - 8; d += 24)
          line3([o.x + d, o.y + o.h + 0.6, 6], [o.x + d, o.y + o.h + 0.6, 50], "rgba(80,70,56,0.5)", 2);
        poly3([[o.x+o.w/2-22,o.y+o.h+0.6,0],[o.x+o.w/2+22,o.y+o.h+0.6,0],
               [o.x+o.w/2+22,o.y+o.h+0.6,38],[o.x+o.w/2-22,o.y+o.h+0.6,38]], "#4c4438");
        line3([o.x + o.w / 2, o.y + o.h + 0.8, 2], [o.x + o.w / 2, o.y + o.h + 0.8, 36], "rgba(200,190,170,0.6)", 2);
        if (QL > 0) {
          box(o.x + 8, o.y + o.h + 2, 28, 20, 20, "#96733e", "#775a33", "#60492a", { course: 7, vert: 14, courseCol: "rgba(60,42,20,0.55)" });
          box(o.x + o.w - 36, o.y + o.h + 2, 28, 20, 16, "#8a6a3a", "#6e5430", "#59432a", { course: 6, vert: 14, courseCol: "rgba(60,42,20,0.55)" });
          if (QL === 2) {
            for (let d = 18; d < o.w - 10; d += 26) /* corrugated roof seams */
              line3([o.x + d, o.y + o.h + 3, 53], [o.x + d - 4, o.y + o.h / 2, 72], "rgba(66,58,46,0.5)", 1.8);
            for (let i = 0; i < 3; i++) { /* rust weeps down the wall */
              const rx2 = o.x + 14 + hash2(oi * 5, i * 11) * (o.w - 28);
              poly3([[rx2,o.y+o.h+0.9,50],[rx2+8,o.y+o.h+0.9,50],[rx2+6,o.y+o.h+0.9,12],[rx2+2,o.y+o.h+0.9,12]],
                "rgba(146,84,48,0.45)");
            }
            circle3(o.x + o.w - 20, o.y + o.h / 2, 74, 7, "#6e6252"); /* roof vent */
            circle3(o.x + o.w - 20, o.y + o.h / 2, 78, 4.5, "#7d7264");
          }
        }
      } else if (o.kind === "tower") {
        /* watchtower: braced legs, cabin with slit windows, pyramid roof */
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        if (QL > 0) groundEllipse(cx + 16, cy + 12, o.w * 0.62, o.h * 0.4, "rgba(90,66,42,0.32)");
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
          line3([cx + sx * o.w * 0.42, cy + sy * o.h * 0.42, 0],
                [cx + sx * o.w * 0.3, cy + sy * o.h * 0.3, 74], "#6e5840", 5.5);
        }
        if (QL > 0) {
          line3([o.x + 4, o.y + o.h - 2, 12], [o.x + o.w - 4, o.y + o.h - 2, 62], "#7d6448", 3);
          line3([o.x + o.w - 4, o.y + o.h - 2, 12], [o.x + 4, o.y + o.h - 2, 62], "#7d6448", 3);
          for (let zz = 10; zz < 70; zz += 13)
            line3([cx - 9, o.y + o.h - 1, zz], [cx + 9, o.y + o.h - 1, zz], "#8a7358", 2.6);
        }
        box(cx - o.w * 0.42, cy - o.h * 0.42, o.w * 0.84, o.h * 0.84, 96, "#c8a878", "#a8895e", "#8f7350", { vert: 9, speckle: 10, courseCol: "rgba(84,62,38,0.5)" });
        poly3([[cx-o.w*0.3,cy+o.h*0.43,80],[cx+o.w*0.3,cy+o.h*0.43,80],
               [cx+o.w*0.3,cy+o.h*0.43,90],[cx-o.w*0.3,cy+o.h*0.43,90]], "#241f18");
        const twParts = [
          { pts: [[cx-o.w*0.52,cy+o.h*0.52,96],[cx+o.w*0.52,cy+o.h*0.52,96],[cx,cy,122]], fill: "#9c5a3c" },
          { pts: [[cx+o.w*0.52,cy-o.h*0.52,96],[cx-o.w*0.52,cy-o.h*0.52,96],[cx,cy,122]], fill: "#aa6844" },
          { pts: [[cx-o.w*0.52,cy-o.h*0.52,96],[cx-o.w*0.52,cy+o.h*0.52,96],[cx,cy,122]], fill: "#8f5136" },
          { pts: [[cx+o.w*0.52,cy+o.h*0.52,96],[cx+o.w*0.52,cy-o.h*0.52,96],[cx,cy,122]], fill: "#a05f3e" },
        ];
        for (const rp of twParts)
          rp.depth = depthOf(rp.pts.reduce((a2, q) => a2 + q[0], 0) / 3,
                             rp.pts.reduce((a2, q) => a2 + q[1], 0) / 3, 105);
        twParts.sort((a2, b2) => b2.depth - a2.depth);
        for (const rp of twParts) poly3(rp.pts, rp.fill);
        if (QL > 0 && (now % 2000) < 260) circle3(cx, cy, 126, 4.5, "#ff5040");
        if (QL === 2) {
          for (let d = -o.w * 0.4; d < o.w * 0.4; d += 10) /* platform planks */
            line3([cx + d, cy - o.h * 0.42, 74.5], [cx + d, cy + o.h * 0.42, 74.5], "rgba(84,62,38,0.55)", 1.8);
          for (let i = 0; i < 6; i++) /* sandbags at the tower foot */
            circle3(o.x + 6 + i * (o.w - 10) / 5, o.y + o.h + 5, 7, 7, i % 2 ? "#97855f" : "#847252");
          circle3(cx + o.w * 0.3, cy + o.h * 0.3, 100, 5.5, "#3c4038"); /* searchlight */
          circle3(cx + o.w * 0.3, cy + o.h * 0.3, 101, 3.4, "#ffe9a8");
        }
      } else if (o.kind === "fueltank") {
        /* explosive refinery fuel tank: banded cylinder + hazard stripe */
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2, R = o.w / 2;
        if (QL > 0) groundEllipse(cx + 16, cy + 12, R * 1.12, R * 0.66, "rgba(90,66,42,0.34)");
        circle3(cx, cy, 7, R, "#8d8272");
        circle3(cx, cy, 15, R * 0.995, "#948874");
        circle3(cx, cy, 23, R * 0.99, "#9c9080");
        circle3(cx, cy, 31, R * 0.985, "#a49884");
        circle3(cx, cy, 39, R * 0.98, "#a89a88");
        circle3(cx, cy, 47, R * 0.97, "#b0a28c");
        circle3(cx, cy, 53, R * 0.94, "#b8aa94");
        circle3(cx, cy, 56, R * 0.82, "#c2b49c");
        circle3(cx, cy, 58, R * 0.55, "#cbbca4");
        if (QL > 0) {
          circle3(cx, cy, 27, R * 1.0, "rgba(196,74,44,0.9)");
          circle3(cx, cy, 30, R * 0.99, "#a49884");
          line3([cx - R * 0.7, cy + R * 0.72, 6], [cx - R * 0.7, cy + R * 0.72, 50], "#6e6252", 4);
          circle3(cx + R * 0.34, cy - R * 0.2, 59, 7, "#7d7264");
          if (QL === 2) {
            for (let zz = 12; zz < 50; zz += 9) /* ladder rungs */
              line3([cx - R * 0.7 - 4, cy + R * 0.72, zz], [cx - R * 0.7 + 4, cy + R * 0.72, zz], "#8a7c66", 2);
            for (let i = 0; i < 4; i++) { /* rust streaks */
              const rx2 = cx - R * 0.5 + i * R * 0.34;
              poly3([[rx2,cy+R*0.92,46],[rx2+7,cy+R*0.92,46],[rx2+5,cy+R*0.92,14],[rx2+2,cy+R*0.92,14]],
                "rgba(150,88,48,0.45)");
            }
            ring3(cx, cy, 57.5, R * 0.8, "rgba(255,244,214,0.5)", 2); /* sunlit top rim */
            for (let i = 0; i < 6; i++) { /* hazard chevrons on the band */
              const hx2 = cx - R * 0.75 + i * R * 0.3;
              line3([hx2, cy + R * 0.94, 24], [hx2 + 7, cy + R * 0.94, 30], "rgba(40,32,24,0.75)", 2.6);
            }
          }
          const c = project([cx, cy + R + 4, 30]);
          if (c && c.depth < 1000) {
            g.fillStyle = "#ffd76a";
            g.font = "800 " + clamp(13 * c.scale, 8, 18) + "px system-ui, sans-serif";
            g.textAlign = "center"; g.textBaseline = "middle";
            g.fillText("⚠ FUEL", c.x, c.y);
          }
        }
        if (hpFrac < 0.65 && QL > 0) {
          const ph = (now / 900 + oi * 0.4) % 1;
          circle3(cx + ph * 14, cy, 60 + ph * 30, 5 + ph * 9, "rgba(70,62,54," + (0.4 * (1 - ph)) + ")");
        }
      } else if (o.kind === "pipeline") {
        /* low pipeline on supports: hard cover you can shoot over the top of */
        const horiz = o.w >= o.h, len = horiz ? o.w : o.h;
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        if (QL > 0) groundEllipse(cx + 10, cy + 8, horiz ? len * 0.52 : 20, horiz ? 20 : len * 0.52, "rgba(90,66,42,0.3)");
        for (let d = 16; d < len; d += 52) {
          const px = horiz ? o.x + d : cx, py = horiz ? cy : o.y + d;
          box(px - 7, py - 7, 14, 14, 13, "#8a7c66", "#71634f", "#5d5142", { course: 7 });
        }
        const a = horiz ? [o.x + 4, cy, 21] : [cx, o.y + 4, 21];
        const b = horiz ? [o.x + o.w - 4, cy, 21] : [cx, o.y + o.h - 4, 21];
        line3(a, b, "#7d7264", 17);
        line3([a[0], a[1], 26], [b[0], b[1], 26], "#9c9080", 9);
        if (QL > 0) {
          for (let d = 40; d < len - 10; d += 64) {
            const px = horiz ? o.x + d : cx, py = horiz ? cy : o.y + d;
            circle3(px, py, 30, 8.5, "#a33b2e");
            circle3(px, py, 34, 4.5, "#c9b896");
            if (QL === 2) {
              line3([px - 7, py, 34], [px + 7, py, 34], "#7d2e24", 2);
              line3([px, py - 7, 34], [px, py + 7, 34], "#7d2e24", 2);
            }
          }
          if (QL === 2) for (let d = 26; d < len - 8; d += 52) { /* flange rings + rust */
            const px = horiz ? o.x + d : cx, py = horiz ? cy : o.y + d;
            circle3(px, py, 21, 10.5, "rgba(96,86,72,0.9)");
            circle3(px, py, 21, 8.6, "#7d7264");
            circle3(px + 6, py + 6, 13, 4.5, "rgba(150,88,48,0.55)");
          }
        }
      } else {
        box(o.x, o.y, o.w, o.h, 62, "#cdbb9c", "#bca982", "#a08d6c", { course: 11, vert: 24, speckle: 18 });
        const wins = Math.max(2, Math.floor(o.w / 36));
        for (let i = 0; i < wins; i++) {
          const wx = o.x + 14 + i * ((o.w - 28) / Math.max(1, wins - 1));
          const lit = (oi + i) % 3 === 0 && hpFrac > 0.4;
          poly3([[wx-7,o.y+o.h+0.5,33],[wx+7,o.y+o.h+0.5,33],[wx+7,o.y+o.h+0.5,51],[wx-7,o.y+o.h+0.5,51]], "#e6dcc4");
          poly3([[wx-5.5,o.y+o.h+0.7,35],[wx+5.5,o.y+o.h+0.7,35],[wx+5.5,o.y+o.h+0.7,49],[wx-5.5,o.y+o.h+0.7,49]],
            lit ? "#e8b45e" : "#2c3442");
          line3([wx, o.y + o.h + 0.9, 35], [wx, o.y + o.h + 0.9, 49], "#e6dcc4", 1.6);
          if (QL > 0) {
            poly3([[wx-11,o.y+o.h+0.6,34],[wx-7.5,o.y+o.h+0.6,34],[wx-7.5,o.y+o.h+0.6,50],[wx-11,o.y+o.h+0.6,50]], "#4c5e3a");
            poly3([[wx+7.5,o.y+o.h+0.6,34],[wx+11,o.y+o.h+0.6,34],[wx+11,o.y+o.h+0.6,50],[wx+7.5,o.y+o.h+0.6,50]], "#4c5e3a");
          }
        }
        if (QL > 0) { /* east-face window */
          poly3([[o.x+o.w+0.5,o.y+o.h/2-6,35],[o.x+o.w+0.5,o.y+o.h/2+6,35],
                 [o.x+o.w+0.5,o.y+o.h/2+6,49],[o.x+o.w+0.5,o.y+o.h/2-6,49]], "#2c3442");
        }
        poly3([[o.x+o.w/2-8,o.y+o.h+0.5,0],[o.x+o.w/2+8,o.y+o.h+0.5,0],
               [o.x+o.w/2+8,o.y+o.h+0.5,30],[o.x+o.w/2-8,o.y+o.h+0.5,30]], "#5a4632");
        circle3(o.x + o.w / 2 + 5, o.y + o.h + 1.2, 15, 1.8, "#c9a84c");
        box(o.x + o.w / 2 - 12, o.y + o.h, 24, 9, 4, "#9c958a", "#7d776c", "#666158", { topLines: 8 });
        const ridgeY = o.y + o.h / 2, ridgeZ = 92, eaveZ = 62;
        const roofParts = [
          { pts: [[o.x-6,o.y+o.h+4,eaveZ],[o.x+o.w+6,o.y+o.h+4,eaveZ],[o.x+o.w-8,ridgeY,ridgeZ],[o.x+8,ridgeY,ridgeZ]],
            fill: hpFrac < 0.4 ? "#6e4034" : "#96503c" },
          { pts: [[o.x+o.w+6,o.y-4,eaveZ],[o.x-6,o.y-4,eaveZ],[o.x+8,ridgeY,ridgeZ],[o.x+o.w-8,ridgeY,ridgeZ]],
            fill: hpFrac < 0.4 ? "#7a483a" : "#a85a42" },
          { pts: [[o.x-6,o.y-4,eaveZ],[o.x-6,o.y+o.h+4,eaveZ],[o.x+8,ridgeY,ridgeZ]], fill: "#cdbb9c" },
          { pts: [[o.x+o.w+6,o.y+o.h+4,eaveZ],[o.x+o.w+6,o.y-4,eaveZ],[o.x+o.w-8,ridgeY,ridgeZ]], fill: "#bca982" },
        ];
        for (const rp of roofParts)
          rp.depth = depthOf(rp.pts.reduce((a2, q) => a2 + q[0], 0) / rp.pts.length,
                             rp.pts.reduce((a2, q) => a2 + q[1], 0) / rp.pts.length, 78);
        roofParts.sort((a2, b2) => b2.depth - a2.depth);
        for (const rp of roofParts) poly3(rp.pts, rp.fill);
        if (QL > 0) for (let t = 0.18; t < 1; t += 0.18) { /* roof tile rows */
          const ty = o.y + o.h + 4 + (ridgeY - o.y - o.h - 4) * t, tz = eaveZ + (ridgeZ - eaveZ) * t;
          line3([o.x - 4 + 12 * t, ty, tz + 0.6], [o.x + o.w + 4 - 12 * t, ty, tz + 0.6], "rgba(70,36,28,0.45)", 1.8);
        }
        if (QL === 2) {
          for (let d = 14; d < o.w - 8; d += 15) /* tile channels down the slope */
            line3([o.x + d, o.y + o.h + 4, eaveZ + 0.6], [o.x + d - 4, ridgeY, ridgeZ + 0.6],
              "rgba(70,36,28,0.32)", 1.5);
          for (let i = 0; i < wins; i++) { /* glass reflection slash */
            const wx = o.x + 14 + i * ((o.w - 28) / Math.max(1, wins - 1));
            line3([wx - 4, o.y + o.h + 1, 37], [wx + 3, o.y + o.h + 1, 47], "rgba(220,236,244,0.55)", 2);
          }
          poly3([[o.x-2,o.y+o.h+0.7,9],[o.x+o.w+2,o.y+o.h+0.7,9],[o.x+o.w+2,o.y+o.h+0.7,0],[o.x-2,o.y+o.h+0.7,0]],
            "rgba(96,88,76,0.65)"); /* stone foundation */
          for (let i = 0; i < 4; i++) /* ivy up the corner */
            circle3(o.x + 5 + (i % 2) * 8, o.y + o.h + 1.2, 12 + i * 11, 5.6,
              i % 2 ? "rgba(66,94,44,0.66)" : "rgba(52,78,36,0.66)");
          circle3(o.x + o.w / 2 - 16, o.y + o.h + 8, 6, 5.5, "#a85a3c");
          circle3(o.x + o.w / 2 + 16, o.y + o.h + 8, 6, 5.5, "#96503a");
        }
        line3([o.x + 8, ridgeY, ridgeZ + 1], [o.x + o.w - 8, ridgeY, ridgeZ + 1], "#7c4434", 4);
        const chX = o.x + o.w - 28, chY = ridgeY - 6;
        /* chimney stack only above the roofline */
        poly3([[chX,chY+12,80],[chX+12,chY+12,80],[chX+12,chY+12,112],[chX,chY+12,112]], "#7d6650");
        poly3([[chX+12,chY,80],[chX+12,chY+12,80],[chX+12,chY+12,112],[chX+12,chY,112]], "#67543f");
        poly3([[chX-1.5,chY-1.5,112],[chX+13.5,chY-1.5,112],[chX+13.5,chY+13.5,112],[chX-1.5,chY+13.5,112]], "#8a7460");
        poly3([[chX+2.5,chY+2.5,112.6],[chX+9.5,chY+2.5,112.6],[chX+9.5,chY+9.5,112.6],[chX+2.5,chY+9.5,112.6]], "#2c2620");
        if (QL > 0 && hpFrac > 0.55) { /* chimney smoke */
          for (let i = 0; i < 3; i++) {
            const ph = ((now / 2400) + i / 3 + oi * 0.37) % 1;
            circle3(chX + 6 + ph * 26, chY + 6 - ph * 7, 114 + ph * 42, 5 + ph * 11,
              "rgba(228,226,218," + (0.4 * (1 - ph)) + ")");
          }
        }
        if (hpFrac < 0.65) { /* battle damage: cracks + scorch */
          line3([o.x + 16, o.y + o.h + 0.8, 56], [o.x + 26, o.y + o.h + 0.8, 38], "rgba(40,34,28,0.8)", 2);
          line3([o.x + 26, o.y + o.h + 0.8, 38], [o.x + 19, o.y + o.h + 0.8, 20], "rgba(40,34,28,0.8)", 2);
          circle3(o.x + o.w * 0.72, o.y + o.h + 1, 44, 13, "rgba(30,26,20,0.5)");
        }
        if (hpFrac < 0.35) { /* holed roof + rubble */
          poly3([[o.x+o.w*0.3,ridgeY+6,86],[o.x+o.w*0.55,ridgeY+6,86],
                 [o.x+o.w*0.5,o.y+o.h-2,68],[o.x+o.w*0.34,o.y+o.h-2,68]], "#241c16");
          circle3(o.x + o.w * 0.4, o.y + o.h + 14, 6, 12, "#6a5c4c");
          circle3(o.x + o.w * 0.58, o.y + o.h + 18, 5, 9, "#584c3e");
        }
      }
      if (hpFrac < 0.8 && o.kind !== "house" && !flat) {
        circle3(o.x + o.w / 2, o.y + o.h / 2, 30,
          Math.min(o.w, 60) * 0.32, "rgba(30,26,20," + (0.45 * (1 - hpFrac)) + ")");
      }
    }, flat ? { depth: 1000000 }
      : { depthX: clamp(camX, o.x, o.x + o.w), depthY: clamp(camY, o.y, o.y + o.h),
          fadeR: Math.min(190, Math.max(o.w, o.h) / 2 + 34), fadeH: OB_H[o.kind] || 30 });
  });
  TREES.forEach((t, ti) => {
    pushItem(t.x, t.y, 40, () => {
      if (DESERT) {
        /* palm: leaning trunk, drooping fronds, coconuts */
        const hpFracP = clamp((G.treeHp[ti] == null ? TREE_HP : G.treeHp[ti]) / TREE_HP, 0, 1);
        if (G.destroyedTrees.has(ti)) {
          line3([t.x,t.y,2],[t.x+38,t.y+14,3],"#7a5c3e",6);
          circle3(t.x+44, t.y+16, 8, t.r * 0.62, "#5d6e3a");
          line3([t.x,t.y,0],[t.x+3,t.y,14],"#8a6a48",7);
          return;
        }
        if (QL > 0) groundEllipse(t.x + 20, t.y + 13, t.r * 1.35, t.r * 0.72, "rgba(120,88,52,0.34)");
        const lean = ((ti * 37) % 10 - 5) * 1.6;
        const swayP = Math.sin(now / 1300 + ti * 1.7) *
          (G.weather === "sandstorm" ? 7 : G.weather === "dust" ? 4.5 : 1.8);
        const topX = t.x + lean + swayP, topY = t.y - 4;
        line3([t.x,t.y,0],[t.x + lean * 0.4,t.y - 2,34],"#8a6a48",6.5);
        line3([t.x + lean * 0.4,t.y - 2,34],[topX,topY,66],"#96754e",5);
        if (QL > 0) for (let zz = 10; zz < 62; zz += 11) {
          const fx = t.x + lean * (zz / 66);
          line3([fx - 4, t.y - zz * 0.05, zz], [fx + 4, t.y - zz * 0.05, zz], "rgba(110,82,52,0.7)", 2.2);
        }
        const fronds = QL === 0 ? 7 : QL === 1 ? 9 : 12;
        const fullP = 0.5 + hpFracP * 0.5;
        for (let i = 0; i < fronds; i++) {
          const a = (i / fronds) * Math.PI * 2 + ti * 0.7;
          const reach = t.r * 1.58 * fullP;
          const mx = topX + Math.cos(a) * reach * 0.55, my = topY + Math.sin(a) * reach * 0.55;
          const ex = topX + Math.cos(a) * reach, ey = topY + Math.sin(a) * reach;
          const col = i % 2 ? "#4e7438" : "#5d8442";
          line3([topX,topY,66],[mx,my,84],col,3.8);
          line3([mx,my,84],[ex,ey,64],col,2.7);
          if (QL === 2) {
            circle3(ex, ey, 65, 3.8, "#6e9a48");
            const px = Math.cos(a + 0.5), py = Math.sin(a + 0.5);
            line3([mx,my,83],[mx + px * reach * 0.3, my + py * reach * 0.3, 72], col, 2.4);
            line3([mx,my,83],[mx - py * reach * 0.3, my + px * reach * 0.3, 72], col, 2.4);
          }
        }
        circle3(topX, topY, 68, 6.8, "#557c3c");
        if (QL > 0) {
          circle3(topX - 6, topY + 3, 60, 4.2, "#7a5c34");
          circle3(topX + 6, topY + 2, 59, 4.2, "#8a6a3e");
          circle3(topX, topY + 7, 58, 4, "#6e5230");
          if (QL === 2) {
            for (let i = 0; i < 6; i++) { /* dead frond skirt */
              const a = (i / 6) * Math.PI * 2 + ti;
              line3([topX, topY, 64], [topX + Math.cos(a) * 15, topY + Math.sin(a) * 15, 46],
                i % 2 ? "#a8894e" : "#96783e", 2.6);
            }
            circle3(topX - 8, topY + 6, 55, 4.6, "#c46a34"); /* date cluster */
            circle3(topX + 8, topY + 5, 54, 4.2, "#b85e2e");
            circle3(topX - 3, topY - 3, 74, 4.8, "#6e9850"); /* sunlit crown heart */
          }
        }
        return;
      }
      if (G.destroyedTrees.has(ti)) {
        line3([t.x,t.y,2],[t.x+34,t.y+12,2],"#4c3a26",6);
        circle3(t.x+40, t.y+14, 8, t.r * 0.7, "#44512e");
        line3([t.x,t.y,0],[t.x,t.y,12],"#5a4630",7);
        return;
      }
      const hpFrac = clamp((G.treeHp[ti] == null ? TREE_HP : G.treeHp[ti]) / TREE_HP, 0, 1);
      if (QL > 0) groundEllipse(t.x + 17, t.y + 11, t.r * 1.25, t.r * 0.72, "rgba(30,38,20,0.34)");
      line3([t.x,t.y,0],[t.x + 2,t.y,48],"#4c3a26",6.5);
      if (QL > 0) line3([t.x - 2.4,t.y,2],[t.x - 0.6,t.y,44],"rgba(150,120,88,0.6)",2); /* bark highlight */
      if (QL > 0) {
        line3([t.x + 1,t.y,34],[t.x - t.r * 0.7,t.y - 4,58],"#54402c",3.6);
        line3([t.x + 1,t.y,38],[t.x + t.r * 0.75,t.y + 3,62],"#54402c",3.6);
        line3([t.x,t.y,2],[t.x - 9,t.y + 6,2],"#3e2f20",4);
        line3([t.x,t.y,2],[t.x + 10,t.y + 5,2],"#3e2f20",4);
      }
      const sway = Math.sin(now / 1500 + ti * 1.7) * (G.weather === "dust" || G.weather === "sandstorm" ? 4.5 : 1.6);
      const full = 0.55 + hpFrac * 0.45;
      circle3(t.x + t.r * 0.3 + sway, t.y + 5, 54, t.r * 0.95 * full, "#2c4422"); /* shadow mass */
      circle3(t.x + sway, t.y, 62, t.r * 1.08 * full, hpFrac < 0.5 ? "#44542a" : "#36502a");
      circle3(t.x - t.r * 0.55 + sway, t.y - 3, 70, t.r * 0.78 * full, "#3f602f");
      circle3(t.x + t.r * 0.58 + sway, t.y + 3, 68, t.r * 0.74 * full, "#38562b");
      if (hpFrac > 0.35) circle3(t.x - t.r * 0.28 + sway, t.y - 2, 80, t.r * 0.72 * full, "#4c6c33");
      if (hpFrac > 0.55) circle3(t.x + t.r * 0.3 + sway, t.y, 84, t.r * 0.55 * full, "#56763a");
      if (hpFrac > 0.65) circle3(t.x - t.r * 0.42 + sway, t.y - 3, 92, t.r * 0.42, "#6b9046");
      if (QL === 2 && hpFrac > 0.4) { /* leaf-cluster speckle, lit NW / dark SE */
        for (let i = 0; i < 12; i++) {
          const a = hash2(ti * 3, i * 7) * Math.PI * 2;
          const rad = t.r * (0.3 + hash2(i, ti) * 0.62) * full;
          const lx = t.x + Math.cos(a) * rad + sway, ly = t.y + Math.sin(a) * rad * 0.6;
          circle3(lx, ly, 70 + hash2(i * 5, ti) * 20, 3.4 + hash2(ti, i) * 3,
            Math.cos(a) < -0.2 ? "#7ba050" : Math.cos(a) > 0.45 ? "#2f4a24" : "#52763a");
        }
      }
    }, { fadeR: t.r + 26, fadeH: 92 });
  });
  /* structures */
  for (const st of G.structures) {
    pushItem(st.x + st.w / 2, st.y + st.h / 2, 30, () => {
      const cx = st.x + st.w / 2, cy = st.y + st.h / 2;
      if (st.hp <= 0) {
        box(st.x + 4, st.y + 4, Math.max(8, st.w - 8), Math.max(8, st.h - 8), 8, "#4c463c", "#3a352c", "#2e2a22", { speckle: 14 });
        circle3(cx, cy, 10, 16, "#5a5348");
        return;
      }
      if (st.kind === "fence") {
        const horiz = st.w >= st.h, len = horiz ? st.w : st.h;
        for (let d = 4; d < len; d += 26) {
          const px = horiz ? st.x + d : cx, py = horiz ? cy : st.y + d;
          line3([px, py, 0], [px, py, 24], "#5d4a34", 5);
          if (QL > 0) line3([px, py, 24], [px + (horiz ? 7 : 0), py + (horiz ? 0 : 7), 17], "#6e5840", 2.4);
        }
        line3([st.x, cy, 19], [st.x + st.w, cy, 19], "#6e5840", 3.2);
        line3([cx, st.y, 19], [cx, st.y + st.h, 19], "#6e5840", 3.2);
        line3([st.x, cy, 10], [st.x + st.w, cy, 10], "#63503a", 2.8);
        line3([cx, st.y, 10], [cx, st.y + st.h, 10], "#63503a", 2.8);
        if (QL === 2) for (let d = 10; d < len - 6; d += 22) { /* barbed-wire glints */
          const px = horiz ? st.x + d : cx, py = horiz ? cy : st.y + d;
          circle3(px, py, 22, 2.2, "rgba(210,214,218,0.8)");
        }
      } else if (st.kind === "radar") {
        box(st.x, st.y, st.w, st.h, 34, "#6f7469", "#585d54", "#484d45", { course: 12, vert: 18, speckle: 12 });
        line3([cx,cy,34],[cx,cy,84],"#3c4038",5.5);
        const sweep = now / 900;
        const dx2 = Math.cos(sweep) * 30, dy2 = Math.sin(sweep) * 30;
        line3([cx,cy,84],[cx + dx2, cy + dy2, 94],"#8a8f84",4.5);
        circle3(cx + dx2, cy + dy2, 94, 13, "#9aa092");
        circle3(cx + dx2 - 3, cy + dy2 - 2, 96, 9.5, "#b2b8a8");
        circle3(cx + dx2, cy + dy2, 96, 8.5, "#6a7064");
        if (QL === 2) line3([cx, cy, 84], [cx + dx2, cy + dy2, 94], "#565c52", 2.2);
        circle3(cx, cy, 88, 6, TEAM_COLORS[st.team]);
        if (QL > 0 && (now % 1600) < 180) circle3(cx, cy, 104, 4, "#ff5040");
      } else if (st.kind === "bunker") {
        box(st.x, st.y, st.w, st.h, 46, "#8b8b81", "#6f6f65", "#595950", { course: 11, vert: 28, speckle: 14 });
        box(st.x - 4, st.y - 4, st.w + 8, st.h + 8, 52, "#7d7d73", "#62625a", "#4f4f47", { topLines: 18 });
        poly3([[cx-16,st.y+st.h+4.6,26],[cx+16,st.y+st.h+4.6,26],[cx+16,st.y+st.h+4.6,36],[cx-16,st.y+st.h+4.6,36]], "#141410");
        circle3(cx, cy, 56, 10, TEAM_COLORS[st.team]);
      } else if (st.kind === "depot") {
        box(st.x, st.y, st.w, st.h, 40, "#857252", "#69573f", "#554631", { course: 10, vert: 16, speckle: 12, courseCol: "rgba(52,40,24,0.5)" });
        if (QL > 0) { /* tarpaulin over the stores */
          poly3([[st.x+4,st.y+st.h+3,40],[st.x+st.w-4,st.y+st.h+3,40],
                 [st.x+st.w-12,cy,50],[st.x+12,cy,50]], "rgba(96,110,72,0.92)");
          if (QL === 2) for (let d = 16; d < st.w - 10; d += 18)
            line3([st.x + d, st.y + st.h + 3, 41], [st.x + d - 3, cy, 50], "rgba(58,70,44,0.55)", 1.8);
        }
        for (let i = 0; i < 3; i++) {
          circle3(st.x + 16 + i * 22, cy, 44, 8.5, "#a33b2e");
          circle3(st.x + 16 + i * 22, cy, 49, 5, "#c9b896");
        }
        if (QL > 0) {
          box(st.x + 8, st.y + st.h - 4, 26, 20, 20, "#8a6a3a", "#6e5430", "#59432a", { course: 7, vert: 13, courseCol: "rgba(60,42,20,0.55)" });
          box(st.x + st.w - 34, st.y + st.h - 4, 26, 20, 16, "#7d6236", "#63502c", "#504026", { course: 6, vert: 13, courseCol: "rgba(60,42,20,0.55)" });
        }
      } else {
        box(st.x, st.y, st.w, st.h, 66, "#948c7a", "#776f5f", "#615a4c", { course: 12, vert: 24, speckle: 14 });
        if (QL > 0) for (let i = 0; i < 4; i++) {
          const wx = st.x + 18 + i * ((st.w - 36) / 3);
          poly3([[wx-6,st.y+st.h+0.6,36],[wx+6,st.y+st.h+0.6,36],[wx+6,st.y+st.h+0.6,52],[wx-6,st.y+st.h+0.6,52]],
            i % 2 ? "#e8b45e" : "#2c3442");
        }
        const hqParts = [
          { pts: [[st.x-5,st.y+st.h+3,66],[st.x+st.w+5,st.y+st.h+3,66],[st.x+st.w-10,cy,96],[st.x+10,cy,96]], fill: "#6e4a3a" },
          { pts: [[st.x+st.w+5,st.y-3,66],[st.x-5,st.y-3,66],[st.x+10,cy,96],[st.x+st.w-10,cy,96]], fill: "#7d5544" },
        ];
        for (const rp of hqParts)
          rp.depth = depthOf(rp.pts.reduce((a2, q) => a2 + q[0], 0) / 4,
                             rp.pts.reduce((a2, q) => a2 + q[1], 0) / 4, 82);
        hqParts.sort((a2, b2) => b2.depth - a2.depth);
        for (const rp of hqParts) poly3(rp.pts, rp.fill);
        if (QL === 2) for (let t = 0.25; t < 1; t += 0.25) {
          const ty = st.y + st.h + 3 + (cy - st.y - st.h - 3) * t, tz = 66 + 30 * t;
          line3([st.x - 3 + 13 * t, ty, tz + 0.6], [st.x + st.w + 3 - 13 * t, ty, tz + 0.6],
            "rgba(52,32,24,0.45)", 1.8);
        }
        line3([cx,cy,96],[cx,cy,142],"#3c4038",4);
        const wave = Math.sin(now / 240) * 4;
        poly3([[cx,cy,142],[cx + 30,cy + wave * 0.4,136 + wave],[cx,cy,128]], TEAM_COLORS[st.team]);
        circle3(cx, cy, 144, 5, "#c9a84c");
      }
      const c = project([cx, cy, st.kind === "command" ? 118 : 78]);
      if (c && c.depth < 1600 && st.kind !== "fence") {
        const frac = clamp(st.hp / st.maxHp, 0, 1);
        g.font = "700 12px system-ui, sans-serif"; g.textAlign = "center";
        g.fillStyle = "rgba(0,0,0,0.55)";
        const label = st.team.toUpperCase() + " " + st.label;
        const w = g.measureText(label).width + 14;
        g.beginPath(); g.roundRect(c.x - w / 2, c.y - 22, w, 17, 5); g.fill();
        g.fillStyle = "#fff"; g.fillText(label, c.x, c.y - 9);
        g.fillStyle = "rgba(0,0,0,0.6)"; g.fillRect(c.x - 30, c.y - 3, 60, 6);
        g.fillStyle = frac > 0.45 ? "#7fbf3f" : frac > 0.22 ? "#e8a33d" : "#d64541";
        g.fillRect(c.x - 29, c.y - 2, 58 * frac, 4);
      }
    }, { depthX: clamp(camX, st.x, st.x + st.w), depthY: clamp(camY, st.y, st.y + st.h),
         fadeR: Math.max(st.w, st.h) / 2 + 30, fadeH: st.kind === "fence" ? 24 : 96 });
  }
  /* trucks */
  for (const tr of G.trucks) {
    pushItem(tr.x, tr.y, 20, () => {
      const a = tr.angle, ca = Math.cos(a), sa = Math.sin(a);
      const local = (pts, z) => pts.map((pt) => [tr.x + pt[0] * ca - pt[1] * sa, tr.y + pt[0] * sa + pt[1] * ca, z]);
      const dead = tr.hp <= 0;
      poly3(local([[-34,-15],[34,-15],[34,15],[-34,15]], 4), "rgba(0,0,0,0.3)");
      const bed = local([[-34,-14],[6,-14],[6,14],[-34,14]], 26);
      const bedBase = local([[-34,-14],[6,-14],[6,14],[-34,14]], 6);
      for (let i = 0; i < 4; i++) {
        const n = (i + 1) % 4;
        poly3([bedBase[i], bedBase[n], bed[n], bed[i]], dead ? "#3a3a36" : "#5d6644");
      }
      poly3(bed, dead ? "#44443e" : "#6d7a4a");
      poly3(local([[6,-13],[30,-13],[36,-6],[36,10],[30,13],[6,13]], 30), dead ? "#3a3a36" : "#4c5e3a");
      poly3(local([[14,-11],[28,-11],[28,11],[14,11]], 34), dead ? "#2c2c2c" : "#2e3440");
      if (QL > 0) {
        for (const wx of [-24, 22]) for (const wy of [-15, 15]) {
          const wp = local([[wx, wy]], 7)[0];
          circle3(wp[0], wp[1], 7, 7, "#24241f");
          circle3(wp[0], wp[1], 7, 3, "#55554c");
        }
        for (let i = 0; i < 4; i++) {
          const rx = -30 + i * 11;
          const r0 = local([[rx, -14]], 27)[0], r1 = local([[rx, 14]], 27)[0];
          line3(r0, r1, "rgba(40,48,30,0.55)", 2.4);
        }
        const h0 = local([[36, -8]], 16)[0], h1 = local([[36, 8]], 16)[0];
        circle3(h0[0], h0[1], 16, 3, dead ? "#444" : "#ffe9a8");
        circle3(h1[0], h1[1], 16, 3, dead ? "#444" : "#ffe9a8");
        if (!dead) { /* canvas tilt over the load bed */
          poly3(local([[-33,-13],[5,-13],[5,13],[-33,13]], 31), "rgba(110,118,84,0.95)");
          for (let i = 0; i < 4; i++) {
            const rx = -29 + i * 10;
            const r0 = local([[rx, -13]], 31.6)[0], r1 = local([[rx, 13]], 31.6)[0];
            line3(r0, r1, "rgba(72,80,54,0.65)", 2.2);
          }
          const gl = local([[18, -9]], 34.5)[0]; /* windscreen glint */
          line3(gl, local([[26, 6]], 34.5)[0], "rgba(220,238,246,0.6)", 2.4);
        }
      }
      circle3(tr.x, tr.y, 44, 6, tr.done ? "#7fbf3f" : "#ffd76a");
      const c = project([tr.x, tr.y, 56]);
      if (c && c.depth < 1500 && !dead) {
        const frac = clamp(tr.hp / tr.maxHp, 0, 1);
        g.fillStyle = "rgba(0,0,0,0.6)"; g.fillRect(c.x - 28, c.y, 56, 6);
        g.fillStyle = frac > 0.45 ? "#7fbf3f" : frac > 0.22 ? "#e8a33d" : "#d64541";
        g.fillRect(c.x - 27, c.y + 1, 54 * frac, 4);
      }
    });
  }
  /* crates, kits, drops, barrels */
  for (const c of G.crates) {
    if (c.state === "carried") continue;
    pushItem(c.x, c.y, 14, () => {
      groundEllipse(c.x, c.y, 34 + Math.sin(now / 300) * 5, 20, "rgba(255,205,80,0.22)");
      box(c.x - 16, c.y - 16, 32, 32, 24, "#d4ac2e", "#a5821f", "#866a18", { course: 8, vert: 16, courseCol: "rgba(90,66,14,0.55)" });
      if (QL > 0) {
        line3([c.x - 16, c.y + 16.6, 12], [c.x + 16, c.y + 16.6, 12], "rgba(90,66,14,0.7)", 2.4);
        line3([c.x, c.y + 16.6, 1], [c.x, c.y + 16.6, 23], "rgba(90,66,14,0.7)", 2.4);
      }
      circle3(c.x, c.y, 34 + Math.sin(now / 300) * 4, 7, "#ffd76a");
    });
  }
  for (const k of G.kits) {
    pushItem(k.x, k.y, 12, () => {
      const bob = Math.sin(now / 280 + k.x) * 3;
      groundEllipse(k.x, k.y, 40 + Math.sin(now / 280 + k.x) * 6, 24, "rgba(127,220,110,0.2)");
      box(k.x - 15, k.y - 15, 30, 30, 16 + bob, "#e8e4d8", "#b9b4a4", "#9c9787", { speckle: 8, speckleCol: "rgba(120,112,96,0.4)" });
      const c = project([k.x, k.y, 30 + bob]);
      if (c) {
        const s = clamp(11 * c.scale, 6, 20);
        g.fillStyle = "#3f9e4d";
        g.fillRect(c.x - s * 0.28, c.y - s, s * 0.56, s * 2);
        g.fillRect(c.x - s, c.y - s * 0.28, s * 2, s * 0.56);
      }
      ring3(k.x, k.y, 2, 26 + Math.sin(now / 280) * 4, "rgba(127,191,63,0.75)", 3);
    });
  }
  for (const d of G.supplyDrops) {
    pushItem(d.x, d.y, 16, () => {
      groundEllipse(d.x, d.y, 46, 27, "rgba(255,180,90,0.18)");
      box(d.x - 20, d.y - 20, 40, 40, 30, "#96733e", "#775a33", "#60492a", { course: 10, vert: 20, courseCol: "rgba(60,42,20,0.55)" });
      if (QL > 0) {
        line3([d.x - 20, d.y + 20.6, 15], [d.x + 20, d.y + 20.6, 15], "rgba(60,42,20,0.7)", 2.6);
        line3([d.x, d.y + 20.6, 1], [d.x, d.y + 20.6, 29], "rgba(60,42,20,0.7)", 2.6);
        const sway = Math.sin(now / 700 + d.x) * 6;
        circle3(d.x + sway, d.y, 92, 30, "rgba(201,184,150,0.85)");
        circle3(d.x + sway, d.y, 98, 21, "rgba(172,152,116,0.9)");
        line3([d.x + sway - 26, d.y, 84], [d.x - 14, d.y, 32], "rgba(60,52,40,0.8)", 1.8);
        line3([d.x + sway + 26, d.y, 84], [d.x + 14, d.y, 32], "rgba(60,52,40,0.8)", 1.8);
      }
      circle3(d.x, d.y, 48 + Math.sin(now / 260) * 5, 8, "#ffb45a");
      ring3(d.x, d.y, 2, 38, "rgba(255,180,90,0.8)", 3);
    });
  }
  for (const b of G.barrels) {
    if (b.dead) continue;
    pushItem(b.x, b.y, 12, () => {
      if (QL > 0) groundEllipse(b.x + 8, b.y + 6, 17, 9, "rgba(30,34,20,0.32)");
      circle3(b.x, b.y, 9, 11, "#6e3326");
      circle3(b.x, b.y, 15, 10.6, "#8e3a2a");
      circle3(b.x, b.y, 21, 9.8, "#a8452f");
      circle3(b.x, b.y, 24, 8.4, "#b5502f");
      if (QL === 2) {
        circle3(b.x - 4, b.y - 3, 25.5, 3.6, "rgba(255,220,190,0.55)");
        poly3([[b.x+3,b.y+9.5,20],[b.x+8,b.y+9.5,20],[b.x+7,b.y+9.5,6],[b.x+4,b.y+9.5,6]],
          "rgba(120,64,36,0.6)");
      }
      if (QL > 0) {
        circle3(b.x - 3, b.y - 2, 28.5, 3.4, "rgba(232,224,204,0.72)");
        const c = project([b.x, b.y + 12, 17]);
        if (c && c.depth < 900) {
          g.fillStyle = "#f2ead2";
          g.font = "800 " + clamp(9 * c.scale, 6, 13) + "px system-ui, sans-serif";
          g.textAlign = "center"; g.textBaseline = "middle";
          g.fillText("⚠", c.x, c.y);
        }
      }
    });
  }
  /* smoke clouds */
  for (const sm of G.smokes) {
    pushItem(sm.x, sm.y, 30, () => {
      const drift = (now / 90) % 40;
      for (let i = 0; i < 7; i++) {
        const a = i * 0.9 + now / 3200;
        circle3(sm.x + Math.cos(a) * sm.r * 0.48 + drift * 0.4, sm.y + Math.sin(a) * sm.r * 0.42,
          30 + (i % 3) * 17, sm.r * 0.5, i % 2 ? "rgba(196,200,194,0.46)" : "rgba(222,224,216,0.5)");
      }
      circle3(sm.x + drift * 0.4, sm.y, 54, sm.r * 0.58, "rgba(232,233,226,0.52)");
      circle3(sm.x + drift * 0.4, sm.y, 76, sm.r * 0.4, "rgba(238,239,234,0.42)");
    });
  }
  /* items + tanks are drawn together below, depth-sorted as one scene,
     so a tank behind a house/hedge/tree is correctly occluded by it */

  /* tanks, depth-sorted (player included) */
  const skin = SKINS.find((s) => s.id === profile.skin) || SKINS[0];
  const drawTankPov = (def, team, x, y, hullA, turretA, opts) => {
    const scale = opts.scale || 1;
    const L = def.hullL * scale, Wd = def.hullW * scale;
    const hl = def.hullL / 2, hw = def.hullW / 2;
    const body = opts.dead ? "#45453f" : (opts.bodyColor || def.color);
    const dark = opts.dead ? "#33332e" : (opts.darkColor || def.dark);
    const ent = opts.ent || null;
    const hpFrac = opts.hpFrac != null ? opts.hpFrac
      : ent && ent.maxHp ? clamp(ent.hp / ent.maxHp, 0, 1) : 1;
    /* motion state: tread phase, hull pitch under acceleration, roll in turns */
    let pitch = 0, roll = 0, tread = 0;
    if (ent) {
      if (ent._px == null) { ent._px = x; ent._py = y; ent._spd = 0; ent._pitch = 0; ent._roll = 0; ent._tread = 0; ent._hullPrev = hullA; }
      const moved = Math.hypot(x - ent._px, y - ent._py);
      const spd = moved * 60;
      const accel = (spd - ent._spd) * 60;
      const hullRate = angleDiff(ent._hullPrev, hullA) * 60;
      ent._tread += moved;
      ent._pitch += (clamp(-accel * 0.0011, -0.55, 0.55) - ent._pitch) * 0.12;
      ent._roll += (clamp(hullRate * spd * 0.0011, -0.6, 0.6) - ent._roll) * 0.1;
      ent._px = x; ent._py = y; ent._spd = spd; ent._hullPrev = hullA;
      pitch = REDUCED_MOTION ? 0 : ent._pitch;
      roll = REDUCED_MOTION ? 0 : ent._roll;
      tread = ent._tread;
    }
    const lift = pitch * 5 * scale;
    const rollOff = roll * 7;
    const local = (pts, a, z, shrink, offY) => pts.map((pt) => {
      const px = pt[0] * scale * (shrink || 1), py = (pt[1] + (offY || 0)) * scale * (shrink || 1);
      return [x + px * Math.cos(a) - py * Math.sin(a), y + px * Math.sin(a) + py * Math.cos(a), z];
    });
    const localT = (pts, z, shrink) => local(pts, turretA, z, shrink, rollOff);
    const parts = [];
    const addPart = (pts, fill, stroke) => {
      const mx = pts.reduce((sum, q) => sum + q[0], 0) / pts.length;
      const my = pts.reduce((sum, q) => sum + q[1], 0) / pts.length;
      const mz = pts.reduce((sum, q) => sum + q[2], 0) / pts.length;
      parts.push({ depth: depthOf(mx, my, mz), draw: () => poly3(pts, fill, stroke) });
    };
    const addDraw = (pt, draw) => parts.push({ depth: depthOf(pt[0], pt[1], pt[2]), draw });
    const extrude = (pts, a, z0, z1, top, side, offY) => {
      const base = local(pts, a, z0, 1, offY), raised = local(pts, a, z1, 1, offY);
      for (let i = 0; i < pts.length; i++) {
        const n = (i + 1) % pts.length;
        const mx = (pts[i][0] + pts[n][0]) / 2, my = (pts[i][1] + pts[n][1]) / 2;
        const faceAng = a + Math.atan2(my, mx);
        const f = 0.72 + 0.44 * Math.max(0, Math.cos(faceAng - SUN_AZ));
        addPart([base[i], base[n], raised[n], raised[i]], faceTint(side, f));
      }
      addPart(raised, top && top[0] === "#" ? faceTint(top, 1.15) : top);
      return raised;
    };
    /* soft contact shadow, cast south-east away from the sun */
    if (QL > 0) {
      poly3(local([[-hl,-hw-9],[hl,-hw-9],[hl,hw+9],[-hl,hw+9]], hullA, 0.5)
        .map((pt) => [pt[0] + 13 * scale, pt[1] + 9 * scale, pt[2]]), "rgba(28,32,18,0.34)");
    }
    poly3(local([[-hl,-hw-6],[hl,-hw-6],[hl,hw+6],[-hl,hw+6]], hullA, 0.65), "rgba(0,0,0,0.3)");
    /* tracks with animated tread bars + road wheels */
    const wh = WHEELS[def.id] || { n: 6, r: 4 };
    for (const sd of [-1, 1]) {
      const y0 = sd > 0 ? hw : -hw - 10;
      extrude([[-hl, y0], [hl, y0], [hl, y0 + 10], [-hl, y0 + 10]],
        hullA, 0, 11 * scale, opts.dead ? "#2c2c2c" : "#2f2f2a", "#20201d");
      if (QL > 0) {
        const phase = tread % 7;
        for (let tx = -hl + phase; tx < hl - 1; tx += 7) {
          const a = local([[tx, y0 + 0.8]], hullA, 11.6 * scale)[0];
          const b = local([[tx, y0 + 9.2]], hullA, 11.6 * scale)[0];
          addDraw(a, () => line3(a, b, "rgba(0,0,0,0.6)", 2.2 * scale));
        }
        for (let i = 0; i < wh.n; i++) {
          const wx = -hl + 7 + (i * (def.hullL - 14)) / Math.max(1, wh.n - 1);
          const wp = local([[wx, sd * (hw + 5)]], hullA, 6 * scale)[0];
          addDraw(wp, () => {
            circle3(wp[0], wp[1], 6 * scale, wh.r * scale, opts.dead ? "#33332e" : "#4c4c44");
            circle3(wp[0], wp[1], 6.4 * scale, wh.r * 0.45 * scale, "#2a2a26");
          });
        }
        /* mudguard strip */
        extrude([[-hl + 2, sd > 0 ? hw - 1 : -hw - 3], [hl - 2, sd > 0 ? hw - 1 : -hw - 3],
                 [hl - 2, sd > 0 ? hw + 2 : -hw], [-hl + 2, sd > 0 ? hw + 2 : -hw]],
          hullA, 11 * scale, 13.5 * scale, dark, dark);
      }
    }
    /* hull + deck details */
    extrude(hullPoly(def), hullA, 4 * scale, (17 + lift / scale) * scale, body, dark);
    if (QL > 0 && !opts.dead) { /* dust film + mud spatter on the deck, sun rim on the hull edge */
      const dustCol = DESERT ? "rgba(222,192,140,0.4)" : "rgba(104,88,58,0.42)";
      for (let i = 0; i < 7; i++) {
        const sx2 = -hl + 6 + hash2(def.hullL, i * 7.3) * (def.hullL - 12);
        const sy2 = (hash2(i * 3.9, def.hullW) - 0.5) * (def.hullW - 10);
        const dp = local([[sx2, sy2]], hullA, 17.95 * scale + lift)[0];
        addDraw(dp, () => circle3(dp[0], dp[1], 17.95 * scale + lift, (3.4 + hash2(i, 4) * 4) * scale, dustCol));
      }
      const rim0 = local([[-hl + 4, -hw + 1.5]], hullA, 18 * scale + lift)[0];
      const rim1 = local([[hl - 8, -hw + 1.5]], hullA, 18 * scale + lift)[0];
      addDraw(rim0, () => line3(rim0, rim1, "rgba(255,244,205,0.4)", 1.9 * scale));
      for (const sd of [-1, 1]) { /* mud caked on the track tops */
        for (let i = 0; i < 5; i++) {
          const mx = -hl + 8 + i * (def.hullL - 16) / 4;
          const mp = local([[mx, sd * (hw + 5)]], hullA, 12.2 * scale)[0];
          addDraw(mp, () => circle3(mp[0], mp[1], 12.2 * scale, 4.4 * scale,
            DESERT ? "rgba(206,172,118,0.65)" : "rgba(92,72,46,0.65)"));
        }
      }
    }
    const deckZ = 17.6 * scale + lift;
    addPart(local([[-hl+4,-hw+5],[-hl+19,-hw+5],[-hl+19,hw-5],[-hl+4,hw-5]], hullA, deckZ), dark);
    if (QL > 0) { /* engine grilles + exhausts */
      for (let i = 0; i < 3; i++) {
        addPart(local([[-hl+6+i*4.6,-hw+7],[-hl+8.6+i*4.6,-hw+7],[-hl+8.6+i*4.6,hw-7],[-hl+6+i*4.6,hw-7]], hullA, deckZ + 0.5),
          "rgba(18,18,16,0.75)");
      }
      for (const sd of [-1, 1]) {
        const e0 = local([[-hl+2, sd * (hw - 6)]], hullA, 14 * scale)[0];
        const e1 = local([[-hl-5, sd * (hw - 6)]], hullA, 15 * scale)[0];
        addDraw(e0, () => line3(e0, e1, "#3a3a36", 3.4 * scale));
      }
      /* headlights + tow cable + stowage */
      for (const sd of [-1, 1]) {
        const hp2 = local([[hl - 4, sd * (hw - 6)]], hullA, deckZ)[0];
        addDraw(hp2, () => circle3(hp2[0], hp2[1], deckZ, 2.6 * scale, opts.dead ? "#555" : "#ffe9a8"));
      }
      const tc0 = local([[-hl + 8, hw - 2.5]], hullA, deckZ)[0];
      const tc1 = local([[hl - 12, hw - 2.5]], hullA, deckZ)[0];
      addDraw(tc0, () => line3(tc0, tc1, "rgba(40,40,38,0.85)", 1.9 * scale));
      addPart(local([[-hl+21,-hw+3],[-hl+31,-hw+3],[-hl+31,-hw+10],[-hl+21,-hw+10]], hullA, deckZ + 2.4 * scale), dark);
      addPart(local([[hl-26,hw-10],[hl-17,hw-10],[hl-17,hw-3],[hl-26,hw-3]], hullA, deckZ + 2.4 * scale), dark);
    }
    addPart(local([[hl-17,-hw+4],[hl-10,-hw+4],[hl-10,hw-4],[hl-17,hw-4]], hullA, deckZ),
      opts.color || TEAM_COLORS[team]);
    if ((def.id === "panzer4" || def.id === "tiger") && !opts.dead) {
      for (const sd of [-1, 1]) { /* side skirts */
        const y0 = sd > 0 ? hw - 0.5 : -hw - 3.5;
        extrude([[-hl+3, y0], [hl-3, y0], [hl-3, y0+4], [-hl+3, y0+4]],
          hullA, 8 * scale, 19 * scale, dark, dark);
      }
      for (const spot of [[-16,-8],[4,9],[18,-6],[-4,-11],[10,2]]) {
        const c = local([spot], hullA, deckZ + 0.6)[0];
        addDraw(c, () => circle3(c[0], c[1], deckZ + 0.6, 8 * scale, "rgba(74,92,52,0.72)"));
      }
      for (const spot of [[-8,7],[14,8]]) {
        const c = local([spot], hullA, deckZ + 0.7)[0];
        addDraw(c, () => circle3(c[0], c[1], deckZ + 0.7, 6 * scale, "rgba(122,82,52,0.6)"));
      }
    }
    if (def.id === "t34" || def.id === "is2") {
      for (const dy of [-hw / 2, hw / 2]) { /* rear fuel drums */
        extrude([[-hl-3, dy-5],[-hl+6, dy-5],[-hl+6, dy+5],[-hl-3, dy+5]],
          hullA, 6 * scale, 16 * scale, opts.dead ? "#3a3a36" : "#3d4c2e", "#2e3c24");
      }
    }
    /* barrel with recoil, mantlet, muzzle brake, highlight */
    const rec = ent && ent.recoilAt ? Math.exp(-(now - ent.recoilAt) / 95) : 0;
    const barrelZ = 26 * scale + lift * 1.35;
    const shift = -8.5 * rec;
    const bBase = localT([[shift, 0]], barrelZ)[0];
    const bTip = localT([[def.barrel + 6 + shift, 0]], barrelZ)[0];
    const bw = (def.id === "is2" || def.id === "tiger" ? 5.4 : 4.1) * scale;
    addDraw(bTip, () => {
      line3(bBase, bTip, opts.dead ? "#333" : "#33362c", bw);
      const h0 = localT([[shift + 4, 0]], barrelZ + bw * 0.42)[0];
      const h1 = localT([[def.barrel + shift, 0]], barrelZ + bw * 0.42)[0];
      line3(h0, h1, "rgba(255,244,205,0.28)", bw * 0.34);
    });
    if (["panzer4","tiger","is2","cromwell"].includes(def.id)) {
      const m0 = localT([[def.barrel - 4 + shift, 0]], barrelZ)[0];
      addDraw(m0, () => {
        line3(m0, bTip, opts.dead ? "#2a2a2a" : "#24261e", 7.6 * scale);
        if (QL > 0) for (const off of [-2.6, 0, 2.6]) {
          const s0 = localT([[def.barrel + 1 + shift, off]], barrelZ)[0];
          const s1 = localT([[def.barrel + 5 + shift, off]], barrelZ)[0];
          line3(s0, s1, "rgba(0,0,0,0.75)", 1.7 * scale);
        }
      });
    }
    if (["sherman","t34","is2"].includes(def.id) && QL > 0) { /* fume extractor */
      const fp = localT([[def.barrel * 0.62 + shift, 0]], barrelZ)[0];
      addDraw(fp, () => circle3(fp[0], fp[1], barrelZ, bw * 0.95, opts.dead ? "#2e2e2e" : "#3c3f34"));
    }
    extrude([[def.turretR * 0.55, -6], [def.turretR * 0.55 + 9, -5],
             [def.turretR * 0.55 + 9, 5], [def.turretR * 0.55, 6]],
      turretA, 19 * scale + lift, 30 * scale + lift * 1.3, dark, dark, rollOff);
    /* turret */
    extrude(turretPoly(def), turretA, 17 * scale + lift, 31 * scale + lift * 1.35, body, dark, rollOff);
    const roofZ = 31.6 * scale + lift * 1.35;
    addPart(localT(turretPoly(def), roofZ, 0.88), "rgba(0,0,0,0)", opts.color || TEAM_COLORS[team]);
    if (QL > 0 && !opts.dead) { /* turret panel lines + dust */
      for (const off of [-0.45, 0.45]) {
        const pl0 = localT([[-def.turretR * 0.7, def.turretR * off]], roofZ + 0.3)[0];
        const pl1 = localT([[def.turretR * 0.7, def.turretR * off]], roofZ + 0.3)[0];
        addDraw(pl0, () => line3(pl0, pl1, "rgba(24,26,20,0.45)", 1.6 * scale));
      }
      for (let i = 0; i < 4; i++) {
        const dp = localT([[(hash2(i * 6.1, def.turretR) - 0.5) * def.turretR * 1.3,
          (hash2(def.turretR, i * 4.7) - 0.5) * def.turretR * 1.1]], roofZ + 0.35)[0];
        addDraw(dp, () => circle3(dp[0], dp[1], roofZ + 0.35, 3.6 * scale,
          DESERT ? "rgba(222,192,140,0.38)" : "rgba(104,88,58,0.36)"));
      }
    }
    if (QL > 0 && !opts.dead) { /* sun glint across the roof */
      const glint = [];
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        glint.push([-2 + Math.cos(a) * def.turretR * 0.72, -def.turretR * 0.34 + Math.sin(a) * def.turretR * 0.26]);
      }
      addPart(localT(glint, roofZ + 0.4), "rgba(255,244,205,0.15)");
    }
    const cupola = localT([[-3, -def.turretR * 0.32]], 33 * scale + lift * 1.35)[0];
    addDraw(cupola, () => {
      circle3(cupola[0], cupola[1], 33 * scale + lift * 1.35, 5 * scale, dark);
      circle3(cupola[0], cupola[1], 34.4 * scale + lift * 1.35, 3.4 * scale, shade(dark, 1.25));
    });
    if (QL > 0) {
      const hatch = localT([[2, def.turretR * 0.42]], roofZ + 0.5)[0];
      addDraw(hatch, () => circle3(hatch[0], hatch[1], roofZ + 0.5, 3.6 * scale, shade(dark, 1.1)));
      /* roof MG + ammo box */
      const mg0 = localT([[-6, -def.turretR * 0.32]], 35 * scale + lift * 1.35)[0];
      const mg1 = localT([[11, -def.turretR * 0.32]], 35.6 * scale + lift * 1.35)[0];
      addDraw(mg1, () => {
        line3(mg0, mg1, "#22241e", 2.1 * scale);
        circle3(mg0[0], mg0[1], 34 * scale + lift * 1.35, 2.8 * scale, "#3a3d33");
      });
      /* whip antenna, swaying with speed */
      if (!opts.dead) {
        const aBase = localT([[-def.turretR * 0.8, def.turretR * 0.52]], roofZ)[0];
        const sway = Math.sin(now / 420 + x * 0.01) * (2 + Math.min(7, (ent ? ent._spd : 0) * 0.03));
        const aTip = [aBase[0] - Math.cos(turretA) * 13 * scale - Math.sin(turretA) * sway,
                      aBase[1] - Math.sin(turretA) * 13 * scale + Math.cos(turretA) * sway,
                      roofZ + 54 * scale];
        addDraw(aTip, () => line3(aBase, aTip, "rgba(26,26,24,0.85)", 1.15 * scale));
      }
      /* rear stowage bin */
      extrude([[-def.turretR * 1.28, -def.turretR * 0.55], [-def.turretR * 0.95, -def.turretR * 0.55],
               [-def.turretR * 0.95, def.turretR * 0.55], [-def.turretR * 1.28, def.turretR * 0.55]],
        turretA, 20 * scale + lift, 29 * scale + lift * 1.3, dark, dark, rollOff);
    }
    if (!opts.dead && (def.id === "sherman" || def.id === "t34" || def.id === "is2")) {
      const star = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5, rr2 = i % 2 === 0 ? 6.4 : 2.7;
        star.push([3 + Math.cos(a) * rr2, Math.sin(a) * rr2]);
      }
      addPart(localT(star, roofZ + 0.6),
        def.id === "sherman" ? "rgba(245,245,240,0.92)" : "rgba(190,50,40,0.95)");
    }
    if (!opts.dead && (def.id === "panzer4" || def.id === "tiger")) {
      addPart(localT([[0.4,-5.4],[3.6,-5.4],[3.6,6.6],[0.4,6.6]], roofZ + 0.6), "rgba(240,238,230,0.9)");
      addPart(localT([[-4,0],[8,0],[8,3.2],[-4,3.2]], roofZ + 0.65), "rgba(240,238,230,0.9)");
      addPart(localT([[1.2,-4.4],[2.8,-4.4],[2.8,5.6],[1.2,5.6]], roofZ + 0.75), "rgba(28,28,28,0.92)");
      addPart(localT([[-3,0.8],[7,0.8],[7,2.4],[-3,2.4]], roofZ + 0.8), "rgba(28,28,28,0.92)");
      for (const spot of [[4,6],[-7,-4]]) {
        const c = localT([spot], roofZ + 0.5)[0];
        addDraw(c, () => circle3(c[0], c[1], roofZ + 0.5, 6.4 * scale, "rgba(122,82,52,0.5)"));
      }
    }
    if (!opts.dead && def.id === "cromwell") {
      const c = localT([[2, 0]], roofZ + 0.6)[0];
      addDraw(c, () => {
        circle3(c[0], c[1], roofZ + 0.6, 6 * scale, "#2e4a7a");
        circle3(c[0], c[1], roofZ + 0.8, 4 * scale, "#e8e4d8");
        circle3(c[0], c[1], roofZ + 1, 2 * scale, "#b03a30");
      });
    }
    if (opts.boss && !opts.dead) {
      const rear = local([[-hl + 6, 0]], hullA, 24 * scale)[0];
      const pulse = 0.6 + 0.4 * Math.sin(now / 160);
      addDraw(rear, () => {
        circle3(rear[0], rear[1], 24 * scale, 20 * scale, "rgba(255,120,40," + (0.35 * pulse) + ")");
        circle3(rear[0], rear[1], 26 * scale, 11 * scale, "rgba(255,170,60," + pulse + ")");
      });
    }
    parts.sort((a, b) => b.depth - a.depth);
    for (const part of parts) part.draw();
    /* damage smoke / fire, burning wrecks */
    const seedOff = (ent && ent.seed ? ent.seed : (x % 7));
    if (!opts.dead && hpFrac < 0.5 && QL > 0) {
      const sev = 1 - hpFrac / 0.5;
      for (let i = 0; i < 3; i++) {
        const ph = ((now / (1500 - sev * 600)) + i / 3 + seedOff * 0.13) % 1;
        circle3(x - Math.cos(hullA) * 14 * scale + ph * 20, y - Math.sin(hullA) * 14 * scale - ph * 6,
          (34 + ph * 58) * scale, (5 + ph * 13) * scale,
          "rgba(52,50,46," + (0.42 * sev * (1 - ph)) + ")");
      }
      if (hpFrac < 0.28) {
        for (let i = 0; i < 3; i++) {
          const fl = 0.75 + 0.45 * Math.sin(now / 68 + i * 2.1 + seedOff);
          circle3(x + (i - 1) * 9 * scale, y + ((i * 7) % 9 - 4) * scale, 36 * scale,
            7.5 * fl * scale, i === 1 ? "rgba(255,214,106,0.85)" : "rgba(242,110,40,0.8)");
        }
      }
    }
    if (opts.dead && QL > 0) {
      const burn = ent && ent.respawnIn != null ? clamp(ent.respawnIn / 4, 0.25, 1) : 0.7;
      for (let i = 0; i < 4; i++) {
        const fl = 0.7 + 0.5 * Math.sin(now / 74 + i * 1.9 + seedOff * 3);
        circle3(x + (i - 1.5) * 10 * scale, y + ((i * 11) % 13 - 6) * scale, 34 * scale,
          9 * fl * burn * scale, i % 2 ? "rgba(255,170,60,0.82)" : "rgba(226,84,32,0.82)");
      }
      for (let i = 0; i < 3; i++) {
        const ph = ((now / 2100) + i / 3 + seedOff * 0.21) % 1;
        circle3(x + ph * 30, y - ph * 9, (42 + ph * 86) * scale, (8 + ph * 18) * scale,
          "rgba(44,42,40," + (0.4 * burn * (1 - ph)) + ")");
      }
    }
    /* spawn shield */
    if (opts.shield && !opts.dead) {
      ring3(x, y, 6, 44 * scale, "rgba(120,200,255,0.8)", 3);
      ring3(x, y, 34 * scale, 37 * scale, "rgba(120,200,255,0.45)", 2);
    }
    if (opts.carrying && !opts.dead) {
      circle3(x, y, 52 * scale, 9, "#ffd76a");
    }
    /* name + hp: deferred so plates stay readable above objects */
    if ((opts.name || opts.hpFrac != null) && !opts.dead) plateDraws.push(() => {
      const c = project([x, y, 58 * scale]);
      if (c && c.depth < 1700) {
        g.textAlign = "center"; g.textBaseline = "middle";
        if (opts.name) {
          g.font = "700 13px system-ui, sans-serif";
          const w = g.measureText(opts.name).width + 12;
          g.fillStyle = "rgba(0,0,0,0.55)";
          g.beginPath(); g.roundRect(c.x - w / 2, c.y - 18, w, 17, 5); g.fill();
          g.fillStyle = opts.ally ? "#b7dd8f" : "#fff";
          g.fillText(opts.name, c.x, c.y - 9);
        }
        if (opts.hpFrac != null) {
          const frac = clamp(opts.hpFrac, 0, 1), w = 46;
          g.fillStyle = "rgba(0,0,0,0.55)"; g.fillRect(c.x - w / 2, c.y + 1, w, 5);
          g.fillStyle = frac > 0.45 ? "#7fbf3f" : frac > 0.22 ? "#e8a33d" : "#d64541";
          g.fillRect(c.x - w / 2 + 1, c.y + 2, (w - 2) * frac, 3);
        }
      }
    });
  };
  const tankDraws = [];
  const plateDraws = [];
  for (const b of G.bots) {
    if (b.eliminated && b.hp <= 0) continue;
    const d = depthOf(b.x, b.y, 20);
    if (d < -80 || d > viewDist) continue;
    const concealed = b.hidden && !mpAllyView(b) && dist2(p.x, p.y, b.x, b.y) > 230;
    tankDraws.push({ depth: d, draw: () => drawTankPov(b.def, b.team, b.x, b.y, b.hull, b.turret, {
      name: b.hp > 0 && !concealed ? b.name + (b.boss || b.human || MP.active ? "" : " · " + b.personality) : undefined,
      hpFrac: b.hp > 0 && !concealed ? b.hp / b.maxHp : undefined,
      dead: b.hp <= 0, scale: b.boss ? 1 : b.scale, boss: b.boss,
      shield: now < b.protectUntil, carrying: b.carrying, color: b.color,
      ally: mpAllyView(b), ent: b,
    })});
  }
  tankDraws.push({ depth: depthOf(p.x, p.y, 20), draw: () => drawTankPov(G.tank, G.team, p.x, p.y, p.hull, p.turret, {
    dead: p.dead, isPlayer: true, bodyColor: skin.color, darkColor: skin.dark,
    color: MP.active ? mpLocalColor() : undefined, ent: p,
    shield: now < p.protectUntil, carrying: G.playerCarrying,
  })});
  const sceneDraws = items.concat(tankDraws);
  sceneDraws.sort((a, b) => b.depth - a.depth);
  for (const t of sceneDraws) t.draw();
  for (const plate of plateDraws) plate();

  /* shells: glowing tracers with whizz trails */
  for (const sh of G.shells) {
    const a = [sh.x - sh.vx * 0.05, sh.y - sh.vy * 0.05, 26];
    const b = [sh.x, sh.y, 26];
    const col = sh.ammo === "smoke" ? "#e8e8e0" : sh.ammo === "he" ? "#ff9a3c" : "#ffe9a8";
    line3(a, b, sh.ammo === "smoke" ? "rgba(220,220,210,0.35)" : "rgba(255,180,80,0.4)", 7.5);
    line3([sh.x - sh.vx * 0.032, sh.y - sh.vy * 0.032, 26], b, col, 3.4);
    circle3(sh.x, sh.y, 26, 4.6, "rgba(255,220,150,0.55)");
    circle3(sh.x, sh.y, 26, 2.7, "#fff8e0");
  }
  /* typed particles: fire (additive), smoke, sparks, dirt, dust, leaves */
  for (const pt of G.particles) {
    if (pt.delay && pt.life < pt.delay) continue;
    const t01 = clamp((pt.life - (pt.delay || 0)) / Math.max(0.05, pt.maxLife), 0, 1);
    const pr = project([pt.x, pt.y, pt.z || 16]);
    if (!pr || pr.depth > viewDist) continue;
    if (pt.kind === "spark") {
      const tail = project([pt.x - pt.vx * 0.03, pt.y - pt.vy * 0.03, (pt.z || 16) - (pt.vz || 0) * 0.03]);
      g.globalAlpha = 1 - t01;
      g.strokeStyle = pt.color; g.lineWidth = Math.max(1, 1.9 * pr.scale);
      g.beginPath(); g.moveTo(pr.x, pr.y);
      if (tail) g.lineTo(tail.x, tail.y); else g.lineTo(pr.x + 3, pr.y + 3);
      g.stroke();
      g.globalAlpha = 1;
      continue;
    }
    let radius, alpha;
    if (pt.kind === "smoke" || pt.kind === "dust" || pt.kind === "exhaust") {
      radius = pt.size * (0.65 + t01 * 1.5);
      alpha = Math.min(1, t01 * 6) * (1 - t01) * 0.92;
    } else if (pt.kind === "fire") {
      radius = pt.size * (1.25 - t01 * 0.75);
      alpha = 1 - t01 * t01;
    } else if (pt.kind === "trail") {
      radius = pt.size * (1 + t01 * 1.6);
      alpha = (1 - t01) * 0.8;
    } else {
      radius = pt.size * (1 - t01 * 0.35);
      alpha = 1 - t01 * 0.55;
    }
    g.globalAlpha = clamp(alpha, 0, 1);
    if (pt.kind === "fire") g.globalCompositeOperation = "lighter";
    g.fillStyle = pt.color;
    g.beginPath();
    g.arc(pr.x, pr.y, Math.max(0.8, radius * pr.scale), 0, Math.PI * 2);
    g.fill();
    if (pt.kind === "fire") {
      g.fillStyle = "rgba(255,240,200,0.75)";
      g.beginPath();
      g.arc(pr.x, pr.y, Math.max(0.6, radius * 0.45 * pr.scale), 0, Math.PI * 2);
      g.fill();
      g.globalCompositeOperation = "source-over";
    }
    g.globalAlpha = 1;
  }
  /* muzzle + blast flashes (additive, screen-space star) */
  for (const fl of G.flashes) {
    const age = now - fl.at;
    const lifeMs = fl.kind === "blast" ? 190 : 95;
    if (age > lifeMs) continue;
    const c = project([fl.x, fl.y, fl.z || 27]);
    if (!c) continue;
    const ahead = project([fl.x + Math.cos(fl.angle) * 40, fl.y + Math.sin(fl.angle) * 40, fl.z || 27]);
    const screenAng = ahead ? Math.atan2(ahead.y - c.y, ahead.x - c.x) : 0;
    const fade = 1 - age / lifeMs;
    const R = (fl.kind === "blast" ? 66 : 40) * fl.scale * c.scale * (0.7 + fade * 0.5);
    g.save();
    g.globalCompositeOperation = "lighter";
    const glow = g.createRadialGradient(c.x, c.y, 1, c.x, c.y, R * 1.7);
    glow.addColorStop(0, "rgba(255,246,214," + (0.95 * fade) + ")");
    glow.addColorStop(0.35, "rgba(255,178,84," + (0.62 * fade) + ")");
    glow.addColorStop(1, "rgba(255,120,40,0)");
    g.fillStyle = glow;
    g.beginPath(); g.arc(c.x, c.y, R * 1.7, 0, Math.PI * 2); g.fill();
    g.translate(c.x, c.y); g.rotate(screenAng);
    g.fillStyle = "rgba(255,226,160," + (0.92 * fade) + ")";
    g.beginPath();
    const spikes = fl.kind === "blast" ? 9 : 6;
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i / (spikes * 2)) * Math.PI * 2;
      const rr = i % 2 === 0 ? R * (i === 0 ? 1.55 : 1) : R * 0.34;
      const px = Math.cos(a) * rr, py = Math.sin(a) * rr * 0.72;
      if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    g.closePath(); g.fill();
    g.fillStyle = "rgba(255,252,240," + fade + ")";
    g.beginPath(); g.arc(0, 0, R * 0.3, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  G.flashes = G.flashes.filter((fl) => now - fl.at < 220);
  G.shockwaves = G.shockwaves.filter((sw) => now - sw.at < 900);
  g.textAlign = "center"; g.textBaseline = "middle";
  for (const ft of G.floatTexts) {
    const c = project([ft.x, ft.y, 64]);
    if (!c) continue;
    const remain = (ft.until - now) / 1300;
    g.font = "800 16px system-ui, sans-serif";
    g.globalAlpha = clamp(remain, 0, 1);
    g.fillStyle = "rgba(0,0,0,0.55)";
    g.fillText(ft.text, c.x + 1, c.y - (1 - remain) * 26 + 1);
    g.fillStyle = ft.color;
    g.fillText(ft.text, c.x, c.y - (1 - remain) * 26);
    g.globalAlpha = 1;
  }
  /* weather overlays */
  if (G.weather === "fog") {
    const fogGrad = g.createLinearGradient(0, horizonY - 60, 0, H);
    fogGrad.addColorStop(0, "rgba(200,205,196,0.88)");
    fogGrad.addColorStop(0.55, "rgba(200,205,196,0.42)");
    fogGrad.addColorStop(1, "rgba(200,205,196,0.12)");
    g.fillStyle = fogGrad;
    g.fillRect(0, Math.max(0, horizonY - 60), W, H);
    if (QL > 0) { /* drifting fog banks */
      for (let i = 0; i < 6; i++) {
        const span = W + 520;
        const fx = (((i * 431 + now * 0.014) % span) + span) % span - 260;
        const fy = horizonY + 40 + (i % 3) * (H - horizonY) * 0.22;
        const fg = g.createRadialGradient(fx, fy, 8, fx, fy, 230);
        fg.addColorStop(0, "rgba(222,226,216,0.34)");
        fg.addColorStop(1, "rgba(222,226,216,0)");
        g.fillStyle = fg;
        g.beginPath(); g.ellipse(fx, fy, 230, 52, 0, 0, Math.PI * 2); g.fill();
      }
    }
  }
  if (G.weather === "rain") {
    const drops = QL === 2 ? 150 : QL === 1 ? 95 : 45;
    g.strokeStyle = "rgba(190,212,228,0.52)"; g.lineWidth = 1.4; g.lineCap = "round";
    g.beginPath();
    for (let i = 0; i < drops; i++) {
      const rx = ((i * 173 + now * 0.42) % (W + 60)) - 30;
      const ry = ((i * 241 + now * 1.05) % (H + 40)) - 20;
      g.moveTo(rx, ry); g.lineTo(rx - 5, ry + 18);
    }
    g.stroke();
    if (QL > 0) { /* splashes near the ground plane */
      g.strokeStyle = "rgba(205,226,238,0.5)"; g.lineWidth = 1.3;
      for (let i = 0; i < 26; i++) {
        const ph = ((now / 620) + i * 0.37) % 1;
        const sx2 = (i * 337) % W, sy2 = H * 0.62 + ((i * 197) % Math.max(40, H * 0.34));
        g.globalAlpha = (1 - ph) * 0.75;
        g.beginPath(); g.ellipse(sx2, sy2, 3 + ph * 11, 1.2 + ph * 3.6, 0, 0, Math.PI * 2); g.stroke();
      }
      g.globalAlpha = 1;
    }
    const sheen = g.createLinearGradient(0, horizonY, 0, H);
    sheen.addColorStop(0, "rgba(120,150,170,0.05)");
    sheen.addColorStop(1, "rgba(90,118,140,0.22)");
    g.fillStyle = sheen; g.fillRect(0, 0, W, H);
  }
  if (G.weather === "dust" || G.weather === "sandstorm") {
    const storm = G.weather === "sandstorm";
    const grains = (QL === 2 ? 130 : QL === 1 ? 80 : 36) * (storm ? 2 : 1);
    g.strokeStyle = storm ? "rgba(226,192,138,0.72)" : "rgba(222,192,140,0.5)";
    g.lineWidth = storm ? 2.1 : 1.6; g.lineCap = "round";
    g.beginPath();
    for (let i = 0; i < grains; i++) {
      const speed = storm ? 1.9 : 1.15;
      const rx = (((i * 211 + now * speed) % (W + 90)) + W + 90) % (W + 90) - 45;
      const ry = ((i * 167 + Math.sin(now / 500 + i) * 26) % (H + 30) + H + 30) % (H + 30) - 15;
      g.moveTo(rx, ry); g.lineTo(rx + (storm ? 30 : 17), ry + 3);
    }
    g.stroke();
    if (storm && QL > 0) { /* rolling sand walls */
      for (let i = 0; i < 5; i++) {
        const span = W + 560;
        const fx = (((i * 463 + now * 0.32) % span) + span) % span - 280;
        const fy = horizonY + 30 + (i % 3) * (H - horizonY) * 0.26;
        const fg = g.createRadialGradient(fx, fy, 10, fx, fy, 260);
        fg.addColorStop(0, "rgba(216,178,120,0.4)");
        fg.addColorStop(1, "rgba(216,178,120,0)");
        g.fillStyle = fg;
        g.beginPath(); g.ellipse(fx, fy, 260, 64, 0, 0, Math.PI * 2); g.fill();
      }
    }
    const wash = g.createLinearGradient(0, horizonY - 40, 0, H);
    wash.addColorStop(0, storm ? "rgba(198,158,100,0.52)" : "rgba(196,160,105,0.17)");
    wash.addColorStop(1, storm ? "rgba(198,158,100,0.3)" : "rgba(196,160,105,0.17)");
    g.fillStyle = wash;
    g.fillRect(0, 0, W, H);
  }
  /* per-map colour grade: Normandy golden-overcast, Desert bleached glare */
  if (QL > 0) {
    const grade = g.createLinearGradient(0, 0, 0, H);
    if (DESERT) {
      grade.addColorStop(0, "rgba(255,236,196,0.10)");
      grade.addColorStop(0.55, "rgba(255,226,178,0.04)");
      grade.addColorStop(1, "rgba(196,148,92,0.10)");
    } else if (G.weather === "rain" || G.weather === "fog") {
      grade.addColorStop(0, "rgba(150,170,190,0.08)");
      grade.addColorStop(1, "rgba(70,86,96,0.12)");
    } else {
      grade.addColorStop(0, "rgba(255,240,204,0.09)");
      grade.addColorStop(0.55, "rgba(255,232,190,0.03)");
      grade.addColorStop(1, "rgba(84,96,58,0.10)");
    }
    g.fillStyle = grade; g.fillRect(0, 0, W, H);
    if (DESERT && G.weather === "clear" && QL === 2 && !REDUCED_MOTION && horizonY > 40) {
      /* heat shimmer: wavy translucent bands hugging the horizon */
      g.strokeStyle = "rgba(255,248,226,0.16)"; g.lineWidth = 5; g.lineCap = "round";
      for (let band = 0; band < 3; band++) {
        g.beginPath();
        for (let x = 0; x <= W; x += 46) {
          const y = horizonY + 8 + band * 15 + Math.sin(x * 0.02 + now / 240 + band * 2.1) * 3.4;
          if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.stroke();
      }
    }
    const vg0 = g.createRadialGradient(W/2, H/2, Math.min(W,H)*0.46, W/2, H/2, Math.max(W,H)*0.8);
    vg0.addColorStop(0, "rgba(20,18,12,0)");
    vg0.addColorStop(1, DESERT ? "rgba(64,44,22,0.2)" : "rgba(18,22,14,0.22)");
    g.fillStyle = vg0; g.fillRect(0, 0, W, H);
  }
  /* film grain (optional) */
  if (settings.filmGrain && QL > 0 && !REDUCED_MOTION) {
    const vg = g.createRadialGradient(W/2, H/2, Math.min(W,H)*0.42, W/2, H/2, Math.max(W,H)*0.78);
    vg.addColorStop(0, "rgba(24,20,12,0)");
    vg.addColorStop(1, "rgba(24,20,12,0.34)");
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
    if (!drawBattle._grain) {
      const gc = document.createElement("canvas"); gc.width = gc.height = 128;
      const gg = gc.getContext("2d");
      const img = gg.createImageData(128, 128);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = 118 + Math.random() * 120;
        img.data[i] = img.data[i+1] = img.data[i+2] = v; img.data[i+3] = 255;
      }
      gg.putImageData(img, 0, 0);
      drawBattle._grain = gc;
    }
    g.save();
    g.globalAlpha = QL === 2 ? 0.055 : 0.038;
    g.globalCompositeOperation = "overlay";
    const ox = -Math.floor(Math.random() * 128), oy = -Math.floor(Math.random() * 128);
    for (let gx = ox; gx < W; gx += 128) for (let gy = oy; gy < H; gy += 128) {
      g.drawImage(drawBattle._grain, gx, gy);
    }
    g.restore();
  }
  /* low-hp pulse + fresh-hit damage flash + hit direction */
  const hpFrac = p.maxHp ? p.hp / p.maxHp : 1;
  const dmgFlash = clamp((G.dmgFlashUntil - now) / 420, 0, 1);
  if (!p.dead && (hpFrac < 0.35 || dmgFlash > 0)) {
    const pulse = hpFrac < 0.35 ? 0.42 * (1 - hpFrac / 0.35) * (0.82 + 0.18 * Math.sin(now / 260)) : 0;
    const v = g.createRadialGradient(W/2, H/2, Math.min(W,H)*0.32, W/2, H/2, Math.max(W,H)*0.74);
    v.addColorStop(0, "rgba(165,22,10,0)");
    v.addColorStop(1, "rgba(165,22,10," + clamp(pulse + dmgFlash * 0.4, 0, 0.62) + ")");
    g.fillStyle = v; g.fillRect(0, 0, W, H);
  }
  if (!p.dead && now < G.hitDirUntil) {
    const rel = angleDiff(G.chaseAngle, G.hitDirAngle);
    const screenAng = -Math.PI / 2 + rel;
    const fade = clamp((G.hitDirUntil - now) / 1500, 0, 1);
    const R = Math.min(W, H) * 0.215;
    g.save();
    g.strokeStyle = G.hitCrit ? "rgba(255,92,48," + (0.95 * fade) + ")" : "rgba(255,64,48," + (0.85 * fade) + ")";
    g.lineWidth = G.hitCrit ? 8 : 6; g.lineCap = "round";
    g.beginPath(); g.arc(W/2, H/2, R, screenAng - 0.52, screenAng + 0.52); g.stroke();
    const cxp = W/2 + Math.cos(screenAng) * (R + 17), cyp = H/2 + Math.sin(screenAng) * (R + 17);
    g.fillStyle = g.strokeStyle;
    g.beginPath();
    g.moveTo(cxp + Math.cos(screenAng) * 11, cyp + Math.sin(screenAng) * 11);
    g.lineTo(cxp + Math.cos(screenAng + 2.5) * 9, cyp + Math.sin(screenAng + 2.5) * 9);
    g.lineTo(cxp + Math.cos(screenAng - 2.5) * 9, cyp + Math.sin(screenAng - 2.5) * 9);
    g.closePath(); g.fill();
    g.restore();
  }
  /* crosshair + aim readout */
  if (!p.dead && !G.endState) {
    const aimX = p.x + Math.cos(p.turret) * G.aimDist;
    const aimY = p.y + Math.sin(p.turret) * G.aimDist;
    const c = project([aimX, aimY, 20]);
    if (c) {
      const locked = !!G.lockTarget;
      const col = locked ? "#ff5040" : "rgba(255,255,255,0.92)";
      const R = locked ? 17 : 21;
      g.strokeStyle = col; g.lineWidth = 2.4;
      g.beginPath(); g.arc(c.x, c.y, R, 0, Math.PI * 2); g.stroke();
      g.beginPath();
      g.moveTo(c.x - R - 12, c.y); g.lineTo(c.x - R + 4, c.y);
      g.moveTo(c.x + R - 4, c.y); g.lineTo(c.x + R + 12, c.y);
      g.moveTo(c.x, c.y - R - 12); g.lineTo(c.x, c.y - R + 4);
      g.moveTo(c.x, c.y + R - 4); g.lineTo(c.x, c.y + R + 12);
      g.stroke();
      g.fillStyle = col;
      g.beginPath(); g.arc(c.x, c.y, 2.4, 0, Math.PI * 2); g.fill();
      /* reload arc */
      const reloadFrac = 1 - p.reload / RELOAD_SECONDS;
      if (reloadFrac < 1) {
        g.strokeStyle = "#ffb45a"; g.lineWidth = 3.4;
        g.beginPath(); g.arc(c.x, c.y, R + 7, -Math.PI / 2, -Math.PI / 2 + reloadFrac * Math.PI * 2); g.stroke();
      }
      g.font = "800 13px system-ui, sans-serif"; g.textAlign = "center";
      const label = locked
        ? (Math.abs(G.lockTarget.diff) < 0.035 ? "🔒 LOCKED · " : "◎ TARGET · ") + G.lockTarget.name
        : "";
      if (label) {
        g.fillStyle = "rgba(0,0,0,0.55)";
        const w = g.measureText(label).width + 16;
        g.beginPath(); g.roundRect(c.x - w / 2, c.y - R - 34, w, 20, 6); g.fill();
        g.fillStyle = "#ff8a7a";
        g.fillText(label, c.x, c.y - R - 24);
      }
      g.fillStyle = "rgba(0,0,0,0.5)";
      const rangeLabel = Math.round(G.aimDist / 10) + " m · " + G.ammoType.toUpperCase();
      const rw = g.measureText(rangeLabel).width + 14;
      g.beginPath(); g.roundRect(c.x - rw / 2, c.y + R + 14, rw, 19, 6); g.fill();
      g.fillStyle = "#fff";
      g.fillText(rangeLabel, c.x, c.y + R + 24);
      if (now < G.hitMarkerUntil) {
        g.strokeStyle = G.hitMarkerKill ? "#ff5040" : "#ffd76a";
        g.lineWidth = 3.4;
        const s = 11;
        g.beginPath();
        g.moveTo(c.x - s, c.y - s); g.lineTo(c.x - 4, c.y - 4);
        g.moveTo(c.x + s, c.y - s); g.lineTo(c.x + 4, c.y - 4);
        g.moveTo(c.x - s, c.y + s); g.lineTo(c.x - 4, c.y + 4);
        g.moveTo(c.x + s, c.y + s); g.lineTo(c.x + 4, c.y + 4);
        g.stroke();
      }
    }
  }
  if (p.dead && !G.endState) {
    g.fillStyle = "rgba(10,10,12,0.45)";
    g.fillRect(0, 0, W, H);
    g.fillStyle = "#fff";
    g.font = "800 " + clamp(W * 0.045, 24, 44) + "px 'Arial Narrow', sans-serif";
    g.textAlign = "center";
    g.fillText("TANK KNOCKED OUT", W / 2, H * 0.4);
    g.font = "600 18px system-ui, sans-serif";
    g.fillText(G.mode === "boss" ? "Lives left: " + G.bossLives + " — respawning in " + Math.max(0, Math.ceil(p.respawnIn)) + "s"
      : "Respawning in " + Math.max(0, Math.ceil(p.respawnIn)) + "s", W / 2, H * 0.4 + 40);
  }
}
