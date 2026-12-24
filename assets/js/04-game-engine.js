/* ================================================================
   Game engine (all solo vs AI in this edition)  [FILE: assets/js/04-game-engine.js]
   ================================================================ */
const WIN_SCORE = 30;
const BOT_NAMES = { blue:["Sgt. Miller","Cpl. Dawson","Pvt. Ryan","Cpl. Novak"], red:["Lt. Weber","Sgt. Braun","Cpl. Vogel","Lt. Fischer"] };
const BOT_TANKS = { blue:["sherman","cromwell","t34","sherman"], red:["panzer4","tiger","panzer4","is2"] };
const PERSONALITIES = ["aggressive","defensive","tactical","sniper","recon"];
const AMMO_MAX = { ap:24, he:12, smoke:6, special:3 }; /* AP-X: 3 per life, never resupplied mid-life */
const effDamage = (dmg, armor) => Math.max(8, Math.round(dmg * (1 - (armor - 5) * 0.06)));

const G = {
  screen: "lobby", paused: false, endState: null,
  mode: "classic", difficulty: "normal", team: "blue", enemy: "red", tank: TANKS[0], callsign: "Commander",
  DIFF: { dmg:1, hp:1, err:1 },
  player: null, bots: [], shells: [], particles: [], floatTexts: [], trackMarks: [],
  scorch: [], flashes: [], shockwaves: [], hitDirAngle: 0, hitDirUntil: 0, hitCrit: false, dmgFlashUntil: 0,
  kits: [], mines: [], smokes: [], barrels: [], structures: [], supplyDrops: [], artillery: [],
  crates: [], trucks: [], zoneState: [], domScore: { red:0, blue:0 }, heistScore: { red:0, blue:0 },
  score: { red:0, blue:0 }, playerCarrying: false, squadCmd: "attack",
  ammo: { ap:24, he:12, smoke:6, special:3 }, ammoType: "ap", mineCount: 5, grenades: [],
  obstacleHp: [], treeHp: [], destroyedObstacles: new Set(), destroyedTrees: new Set(),
  weather: "clear", weatherUntil: 0, eventAt: 0, banner: null, radarOutUntil: 0,
  shrink: { cx:1200, cy:820, r:1500, targetR:1500, nextAt:0 },
  wave: 0, waveQueue: 0, waveBreakUntil: 0, survivalKills: 0, bossLives: 3,
  convoyRoute: 0, ambushAt: 0, feed: [], feedId: 0,
  matchKills: 0, matchDestroyed: 0, rearCrits: 0, xpEarned: 0, deaths: 0,
  killFeed: [], medal: null, pings: [], killStreak: 0, bestStreak: 0,
  lastKillAt: 0, firstBloodDone: false,
  chaseAngle: 0, aimDist: 430, lockTarget: null, lockId: null, rangeOverrideUntil: 0, matchStartedAt: 0,
  hitMarkerUntil: 0, hitMarkerKill: false, markTimer: 0, hudTimer: 0, repairChannel: 0,
  cam: { x:0, y:0, z:160, angle:0, pitch:0.45, focal:600 },
  size: { w: 960, h: 600 },
};
const keys = new Set();
const mouse = { x:0, y:0, seen:false, down:false };
const touchAim = { x:0, y:0, active:false };
const joy = { x:0, y:0, active:false };
let touchFire = false, manualAim = false;
let padPrevActions = null, padRepairHeld = false;
let lastRumbleAt = 0, lastHitRumbleAt = 0;

function say(text) {
  G.feed.unshift({ id: ++G.feedId, text, at: performance.now() });
  G.feed.length = Math.min(G.feed.length, 5);
}
function killFeedPush(text, kind) {
  G.killFeed.unshift({ text, mine: kind === true || kind === "mine",
    kind: kind === true ? "mine" : (kind || ""), at: performance.now() });
  G.killFeed.length = Math.min(G.killFeed.length, 5);
}
function showMedal(title, sub) {
  G.medal = { title, sub: sub || "", until: performance.now() + 2600 };
}
function pingAt(x, y, color) {
  G.pings.push({ x, y, color: color || "#ffd76a", at: performance.now() });
  if (G.pings.length > 14) G.pings.splice(0, G.pings.length - 14);
}
function showBanner(text) { G.banner = { text, until: performance.now() + 5200 }; say(text); }

/* ---------- sound: fully synthesized WebAudio (zero audio files) ----------
   Master/SFX/Ambient buses -> compressor. Positional sounds pan by
   direction relative to the camera and lowpass with distance, so
   distant guns are muffled thumps and close ones crack. The graph is
   only created on a user gesture (click / key / controller press). */
const AU = { ctx:null, master:null, sfxBus:null, ambBus:null, noiseBuf:null,
  unlocked:false, engine:null, amb:null, lastTick:0, prevReload:0, prevTurret:0,
  prevHull:0, prevX:0, prevY:0, nextBird:0, nextArty:0, nextCrackle:0,
  nextLowBeep:0, lastHover:0, started:0 };
function applyVolumes() {
  if (!AU.ctx) return;
  const t = AU.ctx.currentTime;
  const m = settings.sound ? Math.pow(settings.volMaster / 100, 1.5) * 0.95 : 0;
  AU.master.gain.setTargetAtTime(m, t, 0.03);
  AU.sfxBus.gain.setTargetAtTime(Math.pow(settings.volSfx / 100, 1.35), t, 0.03);
  AU.ambBus.gain.setTargetAtTime(Math.pow(settings.volAmbient / 100, 1.35), t, 0.03);
}
function ensureAudio() {
  if (AU.ctx) { if (AU.ctx.state === "suspended") AU.ctx.resume().catch(() => {}); return true; }
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const ctx = new AC();
    AU.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -15; comp.knee.value = 22; comp.ratio.value = 7;
    comp.attack.value = 0.003; comp.release.value = 0.24;
    comp.connect(ctx.destination);
    AU.master = ctx.createGain(); AU.master.connect(comp);
    AU.sfxBus = ctx.createGain(); AU.sfxBus.connect(AU.master);
    AU.ambBus = ctx.createGain(); AU.ambBus.connect(AU.master);
    const len = ctx.sampleRate * 2;
    AU.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = AU.noiseBuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02; /* pinkish body mixed with white */
      ch[i] = clamp(w * 0.72 + last * 2.4, -1, 1);
    }
    const loopNoise = (type, freq, q) => {
      const src = ctx.createBufferSource(); src.buffer = AU.noiseBuf; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q || 0.6;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(f); f.connect(g); src.start();
      return { src, f, g };
    };
    /* engine: two detuned oscillators + track clatter noise */
    const engGain = ctx.createGain(); engGain.gain.value = 0; engGain.connect(AU.sfxBus);
    const engFilter = ctx.createBiquadFilter(); engFilter.type = "lowpass"; engFilter.frequency.value = 320;
    engFilter.connect(engGain);
    const osc1 = ctx.createOscillator(); osc1.type = "sawtooth"; osc1.frequency.value = 42;
    const osc2 = ctx.createOscillator(); osc2.type = "square"; osc2.frequency.value = 21;
    const og2 = ctx.createGain(); og2.gain.value = 0.55;
    osc1.connect(engFilter); osc2.connect(og2); og2.connect(engFilter);
    osc1.start(); osc2.start();
    const clatter = loopNoise("bandpass", 850, 0.8); clatter.g.connect(AU.sfxBus);
    const turret = loopNoise("bandpass", 420, 2.2); turret.g.connect(AU.sfxBus);
    AU.engine = { gain: engGain, filter: engFilter, osc1, osc2, clatter, turret };
    /* ambience loops: wind, rain patter, boss drone */
    const wind = loopNoise("lowpass", 420, 0.4); wind.g.connect(AU.ambBus);
    const rain = loopNoise("highpass", 2400, 0.4); rain.g.connect(AU.ambBus);
    const droneOsc = ctx.createOscillator(); droneOsc.type = "sine"; droneOsc.frequency.value = 38;
    const droneGain = ctx.createGain(); droneGain.gain.value = 0;
    droneOsc.connect(droneGain); droneGain.connect(AU.ambBus); droneOsc.start();
    AU.amb = { wind, rain, droneGain };
    AU.started = performance.now();
    applyVolumes();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return true;
  } catch (e) { AU.ctx = null; return false; }
}
function audioUnlock() { AU.unlocked = true; ensureAudio(); }
/* positional placement relative to the player/camera */
function auPlace(x, y) {
  const p = G.player;
  if (!p || x == null) return { gain: 1, pan: 0, cutoff: 18000, dist: 0 };
  const dx = x - p.x, dy = y - p.y;
  const dist = Math.hypot(dx, dy);
  const f = { x: Math.cos(G.chaseAngle), y: Math.sin(G.chaseAngle) };
  const side = dx * -f.y + dy * f.x;
  const pan = dist > 8 ? clamp(side / dist, -1, 1) * clamp(dist / 240, 0.15, 1) : 0;
  return {
    gain: 1 / (1 + Math.pow(dist / 300, 1.55)),
    pan,
    cutoff: clamp(16000 * Math.exp(-dist / 430), 240, 16000),
    dist,
  };
}
function auChain(o) {
  const ctx = AU.ctx;
  const t = ctx.currentTime + (o.delay || 0);
  const place = o.own ? { gain: 1, pan: 0, cutoff: 18000 } : auPlace(o.x, o.y);
  const g = ctx.createGain();
  const peak = Math.max(0.0002, (o.gain == null ? 0.3 : o.gain) * place.gain);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + (o.attack || 0.004));
  g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.03, o.dur || 0.3));
  let head = g;
  if (o.filterType) {
    const f = ctx.createBiquadFilter();
    f.type = o.filterType; f.Q.value = o.q || 0.7;
    const f0 = Math.min(o.freq || 1000, place.cutoff);
    f.frequency.setValueAtTime(Math.max(40, f0), t);
    if (o.filterEnd) f.frequency.exponentialRampToValueAtTime(
      Math.max(40, Math.min(o.filterEnd, place.cutoff)), t + (o.dur || 0.3));
    f.connect(g); head = f;
  }
  let tail = g;
  if (ctx.createStereoPanner) {
    const pan = ctx.createStereoPanner();
    pan.pan.setValueAtTime(clamp(o.pan != null ? o.pan : place.pan, -1, 1), t);
    if (o.panEnd != null) pan.pan.linearRampToValueAtTime(clamp(o.panEnd, -1, 1), t + (o.dur || 0.3));
    g.connect(pan); tail = pan;
  }
  tail.connect(o.ambient ? AU.ambBus : AU.sfxBus);
  return { head, t };
}
function auNoise(o) {
  if (!AU.ctx || !settings.sound) return;
  try {
    const c = auChain(o);
    const src = AU.ctx.createBufferSource();
    src.buffer = AU.noiseBuf; src.loop = true;
    src.playbackRate.value = o.rate || 1;
    src.connect(c.head);
    src.start(c.t, Math.random() * 1.4);
    src.stop(c.t + (o.dur || 0.3) + 0.08);
  } catch (e) { /* optional */ }
}
function auTone(o) {
  if (!AU.ctx || !settings.sound) return;
  try {
    const c = auChain(o);
    const osc = AU.ctx.createOscillator();
    osc.type = o.type || "sine";
    osc.frequency.setValueAtTime(Math.max(20, o.freq || 440), c.t);
    if (o.freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), c.t + (o.dur || 0.3));
    osc.connect(c.head);
    osc.start(c.t); osc.stop(c.t + (o.dur || 0.3) + 0.08);
  } catch (e) { /* optional */ }
}
function auClang(x, y, base, gain, own) {
  [1, 2.76, 5.4, 8.9].forEach((m, i) => auTone({
    x, y, own, freq: base * m, freqEnd: base * m * 0.97, type: "triangle",
    dur: 0.34 - i * 0.055, gain: gain / (i + 1.4),
    filterType: "bandpass", q: 1.1,
  }));
}
const sfx = {
  /* cannon: crack + boom + sub thump + tail; heavier calibre = deeper */
  shoot(x, y, calibre, own) {
    if (!AU.ctx) return;
    const p = G.player;
    const isOwn = own || x == null;
    const cx = isOwn && p ? p.x : x, cy = isOwn && p ? p.y : y;
    const cal = calibre || (G.tank ? G.tank.damage : 84);
    const w = clamp((cal - 66) / 96, 0, 1);
    auNoise({ x: cx, y: cy, own: isOwn, dur: 0.09, gain: isOwn ? 0.5 : 0.42,
      filterType: "highpass", freq: 850 - w * 320 });
    auNoise({ x: cx, y: cy, own: isOwn, dur: 0.5 + w * 0.42, gain: isOwn ? 0.95 : 0.85,
      filterType: "lowpass", freq: 620 - w * 260, filterEnd: 130, rate: 0.9 - w * 0.25 });
    auTone({ x: cx, y: cy, own: isOwn, freq: 102 - w * 40, freqEnd: 36, dur: 0.55 + w * 0.4,
      gain: isOwn ? 0.85 : 0.7, type: "sine" });
    auNoise({ x: cx, y: cy, own: isOwn, delay: 0.07, dur: 0.85 + w * 0.5, gain: 0.22,
      filterType: "lowpass", freq: 320, filterEnd: 90, rate: 0.7 });
    if (isOwn) { /* breech clunk as the loader works */
      auNoise({ own: true, delay: 0.42, dur: 0.07, gain: 0.16, filterType: "bandpass", freq: 640, q: 3 });
      auTone({ own: true, delay: 0.42, freq: 210, freqEnd: 140, dur: 0.09, gain: 0.1, type: "triangle" });
    }
  },
  explosion(x, y, big) {
    if (!AU.ctx) return;
    const p = G.player;
    const cx = x == null && p ? p.x : x, cy = y == null && p ? p.y : y;
    const s = big ? 1 : 0.55;
    auNoise({ x: cx, y: cy, dur: 0.1, gain: 0.55 * s, filterType: "highpass", freq: 600 });
    auNoise({ x: cx, y: cy, dur: big ? 1.35 : 0.6, gain: 1.0 * s,
      filterType: "lowpass", freq: big ? 460 : 620, filterEnd: 70, rate: 0.75 });
    auTone({ x: cx, y: cy, freq: big ? 74 : 92, freqEnd: 27, dur: big ? 1.25 : 0.6,
      gain: 0.95 * s, type: "sine" });
    for (let i = 0; i < (big ? 9 : 4); i++) { /* falling debris */
      auNoise({ x: cx + (Math.random() - 0.5) * 90, y: cy + (Math.random() - 0.5) * 90,
        delay: 0.22 + Math.random() * 0.85, dur: 0.05, gain: 0.13,
        filterType: "bandpass", freq: 900 + Math.random() * 1800, q: 2.4 });
    }
  },
  boom(x, y) { sfx.explosion(x, y, true); },
  mineBlast(x, y) {
    sfx.explosion(x, y, true);
    auClang(x, y, 380, 0.2, false);
  },
  barrelChain(x, y) {
    sfx.explosion(x, y, true);
    auNoise({ x, y, delay: 0.12, dur: 0.5, gain: 0.4, filterType: "bandpass", freq: 1500, filterEnd: 500, q: 1.4 });
  },
  /* getting hit: armour clang + thud; rear/critical is sharper + alarm */
  hit(crit) {
    if (!AU.ctx) return;
    auClang(null, null, crit ? 660 : 470, crit ? 0.5 : 0.38, true);
    auNoise({ own: true, dur: 0.22, gain: 0.5, filterType: "lowpass", freq: 900, filterEnd: 160 });
    auTone({ own: true, freq: crit ? 118 : 96, freqEnd: 44, dur: 0.34, gain: 0.6, type: "sine" });
    if (crit) {
      auTone({ own: true, delay: 0.05, freq: 1240, dur: 0.11, gain: 0.13, type: "square" });
      auTone({ own: true, delay: 0.2, freq: 1240, dur: 0.11, gain: 0.13, type: "square" });
    }
  },
  ricochet(x, y) {
    auTone({ x, y, freq: 2500 + Math.random() * 700, freqEnd: 680, dur: 0.34, gain: 0.16, type: "sine" });
    auNoise({ x, y, dur: 0.2, gain: 0.1, filterType: "bandpass", freq: 3400, filterEnd: 1300, q: 4 });
  },
  penetration(x, y) {
    auNoise({ x, y, dur: 0.3, gain: 0.5, filterType: "lowpass", freq: 1400, filterEnd: 220, rate: 0.8 });
    auClang(x, y, 340, 0.3, false);
  },
  impact(x, y, kind) {
    if (kind === "dirt") {
      auNoise({ x, y, dur: 0.34, gain: 0.5, filterType: "lowpass", freq: 520, filterEnd: 110, rate: 0.85 });
      auTone({ x, y, freq: 82, freqEnd: 40, dur: 0.3, gain: 0.4, type: "sine" });
    } else if (kind === "wood") {
      auNoise({ x, y, dur: 0.28, gain: 0.45, filterType: "bandpass", freq: 700, filterEnd: 260, q: 1.2 });
      auTone({ x, y, freq: 160, freqEnd: 80, dur: 0.2, gain: 0.3, type: "triangle" });
    } else { /* concrete / steel */
      auNoise({ x, y, dur: 0.3, gain: 0.45, filterType: "lowpass", freq: 1100, filterEnd: 200 });
      auClang(x, y, 520, 0.16, false);
    }
  },
  whizz(panFrom) {
    const from = clamp(panFrom || 0, -1, 1);
    auNoise({ own: true, pan: from, panEnd: -from * 0.9, dur: 0.3, gain: 0.3,
      filterType: "bandpass", freq: 2100, filterEnd: 850, q: 3.2, attack: 0.07 });
  },
  artilleryWhistle(x, y) {
    auTone({ x, y, freq: 1500, freqEnd: 620, dur: 0.85, gain: 0.1, type: "sine", attack: 0.12 });
    auNoise({ x, y, dur: 0.85, gain: 0.07, filterType: "bandpass", freq: 1600, filterEnd: 700, q: 3, attack: 0.12 });
  },
  smokeHiss(x, y) {
    auNoise({ x, y, dur: 1.5, gain: 0.24, filterType: "highpass", freq: 3200, attack: 0.05, rate: 1.15 });
  },
  heal() {
    if (!AU.ctx) return;
    [660, 880, 1174].forEach((f, i) => auTone({ own: true, delay: i * 0.1, freq: f, dur: 0.26, gain: 0.13, type: "sine" }));
    for (let i = 0; i < 3; i++) auNoise({ own: true, delay: 0.05 + i * 0.13, dur: 0.045, gain: 0.12,
      filterType: "bandpass", freq: 2100 + i * 350, q: 4 });
  },
  resupply() {
    [523, 784].forEach((f, i) => auTone({ own: true, delay: i * 0.09, freq: f, dur: 0.2, gain: 0.12, type: "triangle" }));
    auNoise({ own: true, delay: 0.16, dur: 0.08, gain: 0.14, filterType: "bandpass", freq: 950, q: 2.5 });
  },
  mineDeploy() {
    /* metal clunk + dirt thud, then fast arming beeps, then armed tone */
    auNoise({ own: true, dur: 0.07, gain: 0.24, filterType: "bandpass", freq: 900, q: 2.4 });
    auTone({ own: true, freq: 190, freqEnd: 95, dur: 0.14, gain: 0.22, type: "triangle" });
    auNoise({ own: true, delay: 0.03, dur: 0.16, gain: 0.14, filterType: "lowpass", freq: 420, filterEnd: 140 });
    [0.16, 0.34, 0.52].forEach((d, i) =>
      auTone({ own: true, delay: d, freq: 1560, dur: 0.07, gain: 0.1 - i * 0.02, type: "square" }));
    auTone({ own: true, delay: 0.9, freq: 2090, dur: 0.16, gain: 0.11, type: "square" });
  },
  mineArm(x, y) {
    /* faint positional arming beeps when a nearby enemy drops a mine */
    [0, 0.18, 0.36].forEach((d) =>
      auTone({ x, y, delay: d, freq: 1560, dur: 0.07, gain: 0.16, type: "square" }));
  },
  ready() {
    auNoise({ own: true, dur: 0.05, gain: 0.18, filterType: "bandpass", freq: 1750, q: 3.5 });
    auTone({ own: true, freq: 1180, dur: 0.1, gain: 0.09, type: "square" });
  },
  ammoSwitch() {
    auNoise({ own: true, dur: 0.06, gain: 0.16, filterType: "bandpass", freq: 820, q: 2.6 });
    auTone({ own: true, delay: 0.06, freq: 540, dur: 0.07, gain: 0.08, type: "triangle" });
  },
  repairTick() {
    auNoise({ own: true, dur: 0.05, gain: 0.1, filterType: "bandpass", freq: 1900 + Math.random() * 700, q: 4 });
  },
  smokeThrow(x, y) {
    auNoise({ x, y, dur: 0.32, gain: 0.16, filterType: "bandpass", freq: 900, filterEnd: 2400, q: 2 });
  },
  smokePop(x, y) {
    auNoise({ x, y, dur: 0.22, gain: 0.4, filterType: "lowpass", freq: 900, filterEnd: 200 });
    auTone({ x, y, freq: 240, freqEnd: 90, dur: 0.2, gain: 0.3, type: "sine" });
  },
  specialHit(x, y) {
    auNoise({ x, y, dur: 0.5, gain: 0.7, filterType: "lowpass", freq: 2200, filterEnd: 160, rate: 0.8 });
    auClang(x, y, 240, 0.42, false);
    auTone({ x, y, freq: 66, freqEnd: 30, dur: 0.7, gain: 0.7, type: "sine" });
  },
  trackBreak(x, y) {
    auClang(x, y, 190, 0.5, false);
    auNoise({ x, y, dur: 0.42, gain: 0.4, filterType: "bandpass", freq: 2600, filterEnd: 700, q: 1.6 });
    auTone({ x, y, freq: 120, freqEnd: 48, dur: 0.4, gain: 0.4, type: "triangle" });
  },
  repairStart() { auTone({ own: true, freq: 520, freqEnd: 760, dur: 0.14, gain: 0.1, type: "triangle" }); },
  repairDone() { [587, 880].forEach((f, i) => auTone({ own: true, delay: i * 0.09, freq: f, dur: 0.2, gain: 0.12, type: "triangle" })); },
  repairInterrupt() { auTone({ own: true, freq: 700, freqEnd: 320, dur: 0.18, gain: 0.12, type: "square" }); },
  craterFall(x, y) {
    auNoise({ x, y, dur: 0.9, gain: 0.55, filterType: "lowpass", freq: 420, filterEnd: 60, rate: 0.7 });
    auTone({ x, y, freq: 58, freqEnd: 26, dur: 0.95, gain: 0.65, type: "sine" });
    for (let i = 0; i < 6; i++) auNoise({ x: x + (Math.random() - 0.5) * 120, y: y + (Math.random() - 0.5) * 120,
      delay: 0.15 + i * 0.13, dur: 0.06, gain: 0.16, filterType: "bandpass", freq: 700 + Math.random() * 900, q: 2 });
  },
  killTick() {
    auTone({ own: true, freq: 1560, dur: 0.08, gain: 0.14, type: "square" });
    auTone({ own: true, delay: 0.09, freq: 2090, dur: 0.14, gain: 0.14, type: "square" });
  },
  uiClick() { auTone({ own: true, freq: 640, freqEnd: 520, dur: 0.06, gain: 0.07, type: "triangle" }); },
  uiHover() {
    const now = performance.now();
    if (now - AU.lastHover < 70) return;
    AU.lastHover = now;
    auTone({ own: true, freq: 1350, dur: 0.035, gain: 0.018, type: "sine" });
  },
  join() { [523, 659, 784].forEach((f, i) => auTone({ own: true, delay: i * 0.08, freq: f, dur: 0.18, gain: 0.1, type: "triangle" })); },
  leave() { [784, 659, 523].forEach((f, i) => auTone({ own: true, delay: i * 0.08, freq: f, dur: 0.18, gain: 0.1, type: "triangle" })); },
  readyUp() { auTone({ own: true, freq: 880, dur: 0.12, gain: 0.11, type: "square" }); },
  beep(final) { auTone({ own: true, freq: final ? 1320 : 880, dur: final ? 0.4 : 0.16, gain: 0.13, type: "square" }); },
  horn() {
    if (!AU.ctx) return;
    [146.8, 220].forEach((f) => auTone({ own: true, freq: f, dur: 0.85, gain: 0.13, type: "sawtooth", attack: 0.05 }));
    auNoise({ own: true, dur: 0.7, gain: 0.05, filterType: "lowpass", freq: 700, attack: 0.06 });
  },
  victory() {
    [523, 659, 784, 1046].forEach((f, i) => auTone({ own: true, delay: i * 0.16, freq: f,
      dur: i === 3 ? 0.8 : 0.3, gain: 0.11, type: "sawtooth", attack: 0.03 }));
  },
  defeat() {
    [392, 370, 330, 262].forEach((f, i) => auTone({ own: true, delay: i * 0.24, freq: f,
      dur: i === 3 ? 1.0 : 0.4, gain: 0.1, type: "sawtooth", attack: 0.03 }));
  },
  squad() { auTone({ own: true, freq: 990, dur: 0.09, gain: 0.09, type: "square" }); },
};
/* per-frame audio: engine/turret/ambience follow the battle state */
function audioTick(now, dt) {
  if (!AU.ctx || now - AU.lastTick < 90) return;
  AU.lastTick = now;
  if (AU.ctx.state === "suspended" && AU.unlocked) AU.ctx.resume().catch(() => {});
  const t = AU.ctx.currentTime;
  const inBattle = G.screen === "battle" && G.player;
  const p = G.player;
  const eng = AU.engine, amb = AU.amb;
  if (!inBattle || G.paused) {
    eng.gain.gain.setTargetAtTime(0, t, 0.15);
    eng.clatter.g.gain.setTargetAtTime(0, t, 0.15);
    eng.turret.g.gain.setTargetAtTime(0, t, 0.1);
    amb.wind.g.gain.setTargetAtTime(G.screen === "battle" ? 0.016 : 0.006, t, 0.4);
    amb.rain.g.gain.setTargetAtTime(0, t, 0.3);
    amb.droneGain.gain.setTargetAtTime(0, t, 0.4);
    return;
  }
  /* engine + track clatter follow the drive model exactly: ground
     speed, throttle load and per-track scrub in turns */
  const trackAvg = p.trackL != null ? (Math.abs(p.trackL) + Math.abs(p.trackR)) / 2 : Math.abs(p.speed || 0);
  const speedRatio = clamp(trackAvg / Math.max(60, G.tank.speed), 0, 1.3);
  const hullRate = Math.abs(p.turnRate || 0);
  const turretRate = Math.abs(angleDiff(AU.prevTurret, p.turret)) / Math.max(dt, 0.09);
  AU.prevX = p.x; AU.prevY = p.y; AU.prevHull = p.hull; AU.prevTurret = p.turret;
  const dead = p.dead;
  const rpm = dead ? 0 : 0.3 + speedRatio * 0.8 + Math.abs(p.throttle || 0) * 0.22 + clamp(hullRate, 0, 1.6) * 0.12;
  eng.osc1.frequency.setTargetAtTime(40 + rpm * 62, t, 0.09);
  eng.osc2.frequency.setTargetAtTime(20 + rpm * 31, t, 0.09);
  eng.filter.frequency.setTargetAtTime(260 + rpm * 620, t, 0.12);
  eng.gain.gain.setTargetAtTime(dead ? 0 : 0.045 + speedRatio * 0.085, t, 0.12);
  const onSand = CURMAP.id === "desert" && terrainFactor(p.x, p.y) < 1;
  eng.clatter.g.gain.setTargetAtTime(dead ? 0
    : clamp(speedRatio * 0.05 + hullRate * 0.028, 0, 0.085) * (onSand ? 0.45 : 1), t, 0.1);
  eng.clatter.f.frequency.setTargetAtTime(
    (700 + speedRatio * 700 + hullRate * 900) * (onSand ? 0.55 : 1), t, 0.1);
  eng.turret.g.gain.setTargetAtTime(dead ? 0 : clamp(turretRate * 0.045, 0, 0.055), t, 0.06);
  eng.turret.f.frequency.setTargetAtTime(360 + turretRate * 260, t, 0.06);
  /* reload-ready click */
  if (AU.prevReload > 0.03 && p.reload <= 0 && !dead && !G.endState) sfx.ready();
  AU.prevReload = p.reload;
  /* ambience by weather */
  const w = G.weather;
  const desertWind = CURMAP.id === "desert" ? 0.014 : 0;
  amb.wind.g.gain.setTargetAtTime(
    (w === "sandstorm" ? 0.13 : w === "dust" ? 0.075 : w === "rain" ? 0.03 : w === "fog" ? 0.012 : 0.02) + desertWind, t, 0.5);
  amb.wind.f.frequency.setTargetAtTime(
    w === "sandstorm" ? 950 : w === "fog" ? 240 : w === "dust" ? 700 : CURMAP.id === "desert" ? 520 : 430, t, 0.5);
  amb.rain.g.gain.setTargetAtTime(w === "rain" ? 0.045 : 0, t, 0.5);
  const bossAlive = G.mode === "boss" && G.bots.some((b) => b.boss && b.hp > 0);
  amb.droneGain.gain.setTargetAtTime(bossAlive ? 0.05 : 0, t, 0.6);
  /* scheduled ambience: birds (clear), distant artillery, fire crackle */
  if (w === "clear" && CURMAP.id !== "desert" && now > AU.nextBird) {
    AU.nextBird = now + 5000 + Math.random() * 9000;
    const pan = Math.random() * 1.6 - 0.8, base = 2400 + Math.random() * 1400;
    for (let i = 0; i < 3; i++) auTone({ own: true, pan, ambient: true, delay: i * 0.16,
      freq: base, freqEnd: base * 1.35, dur: 0.11, gain: 0.016, type: "sine" });
  }
  if (now > AU.nextArty) {
    AU.nextArty = now + 7000 + Math.random() * 11000;
    const a = Math.random() * Math.PI * 2;
    auNoise({ x: p.x + Math.cos(a) * 1500, y: p.y + Math.sin(a) * 1500, ambient: true,
      dur: 1.1, gain: 0.5, filterType: "lowpass", freq: 190, filterEnd: 60, rate: 0.7 });
  }
  const burningNear = dead || G.bots.some((b) => b.hp <= 0 && !b.eliminated && dist2(b.x, b.y, p.x, p.y) < 520);
  if (burningNear && now > AU.nextCrackle) {
    AU.nextCrackle = now + 90 + Math.random() * 260;
    auNoise({ own: true, pan: Math.random() * 1.2 - 0.6, dur: 0.05, gain: 0.05 + Math.random() * 0.06,
      filterType: "bandpass", freq: 1100 + Math.random() * 2200, q: 2 });
  }
  if (!dead && p.hp / Math.max(1, p.maxHp) < 0.25 && !G.endState && now > AU.nextLowBeep) {
    AU.nextLowBeep = now + 1150;
    auTone({ own: true, freq: 1175, dur: 0.1, gain: 0.055, type: "square" });
  }
}

/* ---------- vibration feedback ---------- */
function doRumble(duration, strong, weak, deviceMs) {
  if (!settings.vibration) return;
  lastRumbleAt = performance.now();
  if (rumblePad(activePad || pickGamepad(), { duration, strong, weak })) return;
  if (deviceMs) vibrateDevice(deviceMs);
}
function rumbleHit(dmg, crit) {
  const frac = Math.min(1, dmg / Math.max(1, G.player.maxHp));
  const boost = crit ? 1.4 : 1;
  lastHitRumbleAt = performance.now();
  doRumble(
    Math.min(750, (150 + frac * 1200) * boost),
    Math.min(1, (0.4 + frac * 2.6) * boost),
    Math.min(1, (0.3 + frac * 2) * boost),
    Math.round(Math.min(550, (120 + frac * 900) * boost)));
}
function rumbleKnockout() {
  lastHitRumbleAt = performance.now();
  if (!settings.vibration) return;
  lastRumbleAt = performance.now();
  if (!rumblePad(activePad || pickGamepad(), { duration: 950, strong: 1, weak: 1 })) {
    vibrateDevice([220, 80, 380]);
  }
}
function rumbleFire() {
  if (performance.now() - lastRumbleAt < 140) return;
  doRumble(70, 0.32, 0.6);
}
function rumbleNearby(x, y, big) {
  if (!big || !G.player || G.player.dead) return;
  const d = dist2(G.player.x, G.player.y, x, y);
  if (d > 460 || performance.now() - lastRumbleAt < 180) return;
  const s = 1 - d / 460;
  doRumble(120 + s * 280, 0.25 + s * 0.65, 0.2 + s * 0.5);
}

/* ---------- progression hooks ---------- */
function gainXp(n) {
  G.xpEarned += n;
  const gained = awardXp(n);
  if (gained > 0) say("⭐ Level up! You are now level " + levelOf(profile.xp).level +
    " (+" + gained + " upgrade point" + (gained > 1 ? "s" : "") + " — spend in the lobby)");
}
function unlock(id) {
  if (profile.achievements.includes(id)) return;
  profile.achievements.push(id); saveProfile();
  const a = ACHIEVEMENTS.find((x) => x.id === id);
  say("🏅 Achievement: " + (a ? a.name : id) + " (+40 XP)");
  gainXp(40);
}
function onPlayerKill(victimName, opts) {
  opts = opts || {};
  sfx.killTick();
  G.matchKills++;
  profile.totalKills++;
  profile.daily.kills++;
  const now = performance.now();
  G.killStreak = now - G.lastKillAt < 9000 ? G.killStreak + 1 : 1;
  G.lastKillAt = now;
  G.bestStreak = Math.max(G.bestStreak, G.killStreak);
  const xpGain = opts.crater ? 35 : opts.mine ? 30 : opts.special ? 30 : 20;
  if (victimName) killFeedPush((opts.crater ? "☠ CRATER KILL — " : opts.mine ? "💣 MINE KILL — " :
      opts.special ? "🟣 AP-X KILL — " : "💥 ") +
    "You knocked out " + victimName, opts.crater ? "crater" : opts.special ? "special" : opts.mine);
  if (opts.x != null) pingAt(opts.x, opts.y, opts.mine || opts.crater ? "#ff5040" : opts.special ? "#a678e8" : "#ffd76a");
  if (opts.crater) showMedal("Crater Kill", "Shoved into the pit. +35 XP");
  else if (opts.mine) showMedal("Mine Kill", "One mine. One smashed tank. +30 XP");
  else if (opts.special) showMedal("AP-X Kill", "Half their hull in one shot. +30 XP");
  else if (!G.firstBloodDone) showMedal("First Blood", "First knockout of the match");
  else if (G.killStreak === 2) showMedal("Double Kill", "Two knockouts in quick succession");
  else if (G.killStreak === 3) showMedal("Triple Kill", "Three in a row — keep rolling");
  else if (G.killStreak === 4) showMedal("Rampage", "Four-kill streak");
  else if (G.killStreak >= 5) showMedal("Unstoppable", G.killStreak + "-kill streak");
  else if (opts.dist > 650) showMedal("Sharpshooter", "Knockout at " + Math.round(opts.dist / 10) + " m");
  G.firstBloodDone = true;
  if (G.player) floatText(G.player.x, G.player.y - 52,
    "+" + xpGain + " XP", "#ffd76a", 17);
  if (!profile.daily.done && profile.daily.kills >= DAILY_TARGET) {
    profile.daily.done = true;
    say("📅 Daily challenge complete! +" + DAILY_REWARD + " XP");
    gainXp(DAILY_REWARD);
  }
  saveProfile();
  gainXp(xpGain);
  unlock("first-blood");
  if (G.matchKills >= 5) unlock("ace");
}
function endMatch(win, title, text) {
  if (G.endState) return;
  if (win) { profile.wins++; saveProfile(); gainXp(120); unlock("victor"); }
  G.endState = { title, text: text + " · +" + G.xpEarned + " XP this match", win };
  if (win) sfx.victory(); else sfx.defeat();
  say(title + " — " + text);
  setTimeout(() => { if (G.screen === "battle" && G.endState) showEnd(); }, 900);
}

/* ---------- match setup ---------- */
const spawnPoint = (t, slot) => {
  const list = CURMAP.spawns[t] || CURMAP.spawns.blue;
  const raw = list[((slot % list.length) + list.length) % list.length];
  return clearSpawn(raw[0], raw[1], 34);
};
const spawnHull = (t) => CURMAP.hull[t] != null ? CURMAP.hull[t] : (t === "blue" ? 0.6 : Math.PI + 0.6);
let botSeq = 0;
function mkBot(t, i, at, opts) {
  opts = opts || {};
  const def = opts.def || tankById(BOT_TANKS[t][i % BOT_TANKS[t].length]);
  const spRaw = at || spawnPoint(t, i);
  const sp = clearSpawn(spRaw.x, spRaw.y, opts.boss ? 78 : 34);
  const maxHp = opts.maxHp || Math.round(def.hp * G.DIFF.hp * (opts.elite ? 1.9 : 1));
  const bot = {
    id: t + "-bot-" + (botSeq++), name: opts.name || BOT_NAMES[t][i % BOT_NAMES[t].length],
    team: t, def, x: sp.x, y: sp.y,
    hull: spawnHull(t), turret: spawnHull(t),
    hp: maxHp, maxHp, reload: 2.4 + i * 0.5, respawnIn: 0,
    protectUntil: performance.now() + 2500,
    seed: Math.random() * 10, strafe: i % 2 ? 1 : -1,
    personality: PERSONALITIES[(i + (t === "red" ? 2 : 0)) % PERSONALITIES.length],
    scale: opts.elite ? 1.18 : 1, elite: !!opts.elite, boss: false, phase: 1,
    carrying: false, eliminated: false, mineCooldown: 20 + Math.random() * 25,
    summonAt: [], kills: 0, vx: 0, vy: 0, goalX: sp.x, goalY: sp.y, stuckT: 0, lastX: sp.x, lastY: sp.y,
  };
  Object.assign(bot, opts);
  bot.hp = bot.maxHp;
  bot.ammo = { special: 3 };
  tacInit(bot);
  driveReset(bot, bot.x, bot.y, bot.hull);
  return bot;
}
function makeBots() {
  G.bots = [];
  const team = G.team, enemy = G.enemy;
  if (G.mode === "lts") {
    const spots = CURMAP.ltsSpots;
    const names = ["Lt. Weber","Sgt. Braun","Cpl. Vogel","Maj. Hartmann","Cpt. Richter","Sgt. Kruger","Lt. Fischer"];
    spots.forEach((sp, i) => G.bots.push(mkBot(enemy, i, { x: sp[0], y: sp[1] }, { name: names[i] })));
    return;
  }
  if (G.mode === "boss") {
    for (let i = 0; i < 2; i++) G.bots.push(mkBot(team, i, spawnPoint(team, i === 0 ? 0 : 2)));
    const bossDef = Object.assign({}, tankById("tiger"), {
      name: "Landkreuzer 'Maus Prime'", hullL: 150, hullW: 88, turretR: 38, barrel: 96,
      speed: 52, turn: 0.55, turretSpeed: 0.85, damage: 120, armor: 9,
    });
    G.bots.push(mkBot(enemy, 0, { x: CURMAP.bossSpawn[0], y: CURMAP.bossSpawn[1] }, {
      def: bossDef, name: "☠ MAUS PRIME", boss: true, elite: true, scale: 2.25,
      maxHp: Math.round(5200 * G.DIFF.hp), personality: "aggressive", summonAt: [0.66, 0.33],
    }));
    return;
  }
  if (G.mode === "survival") { G.bots.push(mkBot(team, 0, spawnPoint(team, 0))); return; }
  const enemyCount = G.mode === "heist" ? 4 : G.mode === "convoy" ? 2 : 3;
  for (let i = 0; i < enemyCount; i++) G.bots.push(mkBot(enemy, i));
  for (let i = 0; i < 2; i++) G.bots.push(mkBot(team, i, spawnPoint(team, i === 0 ? 0 : 2)));
}
function initMatch() {
  const now = performance.now();
  G.destroyedObstacles = new Set(); G.destroyedTrees = new Set();
  G.obstacleHp = OBSTACLES.map((o) => OBSTACLE_HP[o.kind]);
  G.treeHp = TREES.map(() => TREE_HP);
  G.barrels = CURMAP.barrels.map((p) => ({ x: p[0], y: p[1], hp: 30, dead: false }));
  G.mines = []; G.smokes = []; G.grenades = []; G.artillery = []; G.supplyDrops = [];
  G.shells = []; G.particles = []; G.floatTexts = []; G.trackMarks = [];
  G.scorch = []; G.flashes = []; G.shockwaves = []; G.hitDirUntil = 0; G.dmgFlashUntil = 0;
  G.ammo = Object.assign({}, AMMO_MAX); G.ammoType = "ap"; G.mineCount = 5;
  G.domScore = { red:0, blue:0 }; G.heistScore = { red:0, blue:0 }; G.score = { red:0, blue:0 };
  G.playerCarrying = false;
  G.zoneState = ZONES.map(() => ({ progress: 0, owner: null, tick: 0 }));
  G.crates = G.mode === "heist"
    ? CURMAP.crates[G.enemy].map((p) => ({ x:p[0], y:p[1], home:G.enemy, state:"home", carrier:"" }))
        .concat(CURMAP.crates[G.team].map((p) => ({ x:p[0], y:p[1], home:G.team, state:"home", carrier:"" })))
    : [];
  G.shrink = { cx:CURMAP.shrinkCenter[0], cy:CURMAP.shrinkCenter[1], r:1500, targetR:1500, nextAt: now + 35000 };
  G.wave = 0; G.waveQueue = 0; G.waveBreakUntil = now + 2500; G.survivalKills = 0;
  G.bossLives = 3; G.convoyRoute = 0; G.ambushAt = now + 20000;
  G.trucks = G.mode === "convoy" ? [0,1,2].map((i) => ({
    x: CURMAP.truckStart.x + i * CURMAP.truckStart.stepX,
    y: CURMAP.truckStart.y + i * CURMAP.truckStart.stepY,
    hp: 950, maxHp: 950, wp: 1, done: false, angle: CURMAP.truckStart.angle,
  })) : [];
  if (G.mode === "base") {
    const baseFor = (t, cx, cy) => [
      { id:t+"-cmd", kind:"command", team:t, x:cx-48, y:cy-36, w:96, h:72, hp:1600, maxHp:1600, reload:0, label:"Command" },
      { id:t+"-depot", kind:"depot", team:t, x:cx-132, y:cy+64, w:68, h:50, hp:750, maxHp:750, reload:0, label:"Ammo depot" },
      { id:t+"-radar", kind:"radar", team:t, x:cx+72, y:cy+64, w:54, h:54, hp:600, maxHp:600, reload:0, label:"Radar" },
      { id:t+"-b1", kind:"bunker", team:t, x:cx+(t==="blue"?168:-228), y:cy-118, w:64, h:46, hp:900, maxHp:900, reload:1, label:"Bunker" },
      { id:t+"-b2", kind:"bunker", team:t, x:cx+(t==="blue"?168:-228), y:cy+100, w:64, h:46, hp:900, maxHp:900, reload:2, label:"Bunker" },
      { id:t+"-f1", kind:"fence", team:t, x:cx+(t==="blue"?132:-204), y:cy-52, w:14, h:96, hp:130, maxHp:130, reload:0, label:"Fence" },
    ];
    G.structures = baseFor("blue", CURMAP.baseCenters.blue[0], CURMAP.baseCenters.blue[1])
      .concat(baseFor("red", CURMAP.baseCenters.red[0], CURMAP.baseCenters.red[1]));
  } else {
    G.structures = CURMAP.ambientStructures.map((st) => Object.assign({}, st));
  }
  G.kits = KIT_SPOTS.slice(0, 3).map((p, i) => ({ id: i, x: p[0], y: p[1], at: now }));
  G.kitRespawns = [];
  G.weather = "clear"; G.weatherUntil = now + 65000;
  G.radarOutUntil = 0; G.eventAt = now + 45000; G.banner = null;
  G.endState = null; G.matchKills = 0; G.matchDestroyed = 0; G.rearCrits = 0; G.xpEarned = 0; G.deaths = 0;
  G.killFeed = []; G.medal = null; G.pings = []; G.killStreak = 0; G.bestStreak = 0;
  G.lastKillAt = 0; G.firstBloodDone = false;
  G.squadCmd = "attack"; G.lockId = null; G.lockTarget = null; G.aimDist = 430;
  G.matchStartedAt = now;
  const sp = spawnPoint(G.team, 1);
  const hull = spawnHull(G.team);
  G.player = {
    id: "player", name: G.callsign, team: G.team,
    x: sp.x, y: sp.y, hull, turret: hull, hp: G.tank.hp, maxHp: G.tank.hp,
    reload: 0, dead: false, respawnIn: 0, speed: 0, shake: 0, kills: 0,
    protectUntil: now + 3000,
  };
  tacInit(G.player);
  G.chaseAngle = hull;
  driveReset(G.player, sp.x, sp.y, hull);
  makeBots();
}
function bestSpawn(team, foes) {
  /* valid spawn farthest from live enemies; never in/near the crater */
  let best = null, bestScore = -1;
  for (let slot = 0; slot < 3; slot++) {
    const sp = spawnPoint(team, slot);
    let nearest = 1e9;
    for (const f of foes || []) {
      if (f.hp > 0 && !f.dead) nearest = Math.min(nearest, dist2(sp.x, sp.y, f.x, f.y));
    }
    if (nearest > bestScore) { bestScore = nearest; best = sp; }
  }
  return best || spawnPoint(team, 1);
}
function respawnPlayer() {
  const foes = MP.active ? G.bots : G.bots.filter((b) => b.team !== G.team || G.mode === "lts");
  const sp = bestSpawn(G.team, foes);
  const p = G.player;
  p.x = sp.x; p.y = sp.y;
  p.hull = spawnHull(G.team);
  p.turret = p.hull; p.hp = p.maxHp; p.dead = false; p.speed = 0; p.reload = 0;
  p.healOver = null;
  tacReset(p);
  G.ammo.special = AMMO_MAX.special; /* AP-X restocked per life */
  driveReset(p, sp.x, sp.y, p.hull);
  p.protectUntil = performance.now() + 3000;
  G.chaseAngle = p.hull;
  say("Back in the fight! Full HP + mobility, spawn shield up for 3s.");
}
function startBattle() {
  if (MP.active) mpLeaveRoom();
  settings.callsign = $("callsign").value.trim() || "Commander";
  saveSettings();
  setMap(settings.mapId);
  G.mode = settings.mode; G.difficulty = settings.difficulty;
  G.team = settings.team; G.enemy = settings.team === "blue" ? "red" : "blue";
  G.tank = tankById(settings.tankId); G.callsign = settings.callsign;
  G.DIFF = { easy:{dmg:0.68,hp:0.85,err:1.55}, normal:{dmg:1,hp:1,err:1}, hard:{dmg:1.3,hp:1.22,err:0.62} }[G.difficulty];
  G.feed = [];
  initMatch();
  G.screen = "battle"; G.paused = false;
  $("lobby").classList.add("hidden");
  $("battle").classList.add("on");
  $("endOverlay").classList.remove("on");
  $("pauseOverlay").classList.remove("on");
  $("scoresOverlay").classList.remove("on");
  $("padPanelSlotPause").appendChild($("padPanel"));
  $("touchUI").classList.toggle("on", isTouch());
  resizeCanvas();
  GL3D.resetCamera();
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  AU.prevX = G.player.x; AU.prevY = G.player.y; AU.prevReload = 0;
  sfx.beep(false);
  setTimeout(() => sfx.beep(false), 260);
  setTimeout(() => { sfx.beep(true); sfx.horn(); }, 520);
  say(CURMAP.icon + " " + CURMAP.name + " · " + modeById(G.mode).name + " (" + G.difficulty + ", vs AI) — " + modeById(G.mode).victory);
  if (!activePad) say("Tip: click the battlefield, then press A on your controller to connect it.");
  else say("🎮 Controller connected: " + activePad.id.slice(0, 40));
  menuNav.idx = -1;
  updateHud(true);
}
function quitToLobby() {
  if (MP.active) mpLeaveRoom();
  G.screen = "lobby"; G.paused = false; G.endState = null;
  $("endNote").textContent = "";
  $("btnRematch").textContent = "↻ Rematch";
  $("btnEndLobby").textContent = "Lobby";
  $("battle").classList.remove("on");
  $("lobby").classList.remove("hidden");
  $("padPanelSlotLobby").appendChild($("padPanel"));
  showScreen("home");
  profile = loadProfile();
  renderLobby();
  menuNav.idx = -1;
  window.scrollTo(0, 0);
}
function setPaused(v) {
  if (G.screen !== "battle" || G.endState) return;
  G.paused = v;
  $("pauseOverlay").classList.toggle("on", v);
  if (v) {
    $("pauseObjective").textContent = MP.active
      ? "🌐 Multiplayer room " + MP.code + " — " + objectiveLine() + " · " + scoreLine() +
        ". Multiplayer does not pause: the battle continues while this menu is open" +
        (MP.role === "host" ? " (you are the host — keep this tab active)." : ".")
      : modeById(G.mode).name + " — " + objectiveLine() + " · " + scoreLine();
    $("btnRestart").textContent = MP.active
      ? (MP.role === "host" ? "↻ Restart match (host)" : "↻ Restart (host only)")
      : "↻ Restart battle";
    $("btnQuit").textContent = MP.active ? "✕ Leave room" : "✕ Quit to lobby";
    menuNav.idx = -1;
  }
}
function isTouch() {
  try { return matchMedia("(pointer: coarse)").matches || "ontouchstart" in window; }
  catch (e) { return false; }
}
/* ---------- combat helpers ---------- */
const weaponMult = () => 1 + profile.upgrades.weapon * 0.04;
const armorMult = () => 1 - profile.upgrades.armor * 0.04;
const engineMult = () => 1 + profile.upgrades.engine * 0.04;
function dirMult(targetHull, tx, ty, fx, fy) {
  const incoming = Math.atan2(ty - fy, tx - fx);
  const rel = Math.abs(angleDiff(targetHull, incoming));
  if (rel > Math.PI * 0.75) return { mult: 0.62, zone: "front" };
  if (rel < Math.PI * 0.25) return { mult: 1.55, zone: "rear" };
  return { mult: 1.0, zone: "side" };
}
function spawnP(pt) {
  G.particles.push(pt);
  const cap = particleBudget();
  if (G.particles.length > cap) G.particles.splice(0, G.particles.length - cap);
}
function addScorch(x, y, r) {
  G.scorch.push({ x, y, r: r * (0.8 + Math.random() * 0.45), a: Math.random() * Math.PI });
  if (G.scorch.length > 110) G.scorch.splice(0, G.scorch.length - 110);
}
function muzzleFlash(x, y, angle, scale) {
  const sc = scale || 1;
  G.flashes.push({ x, y, z: 27 * sc, angle, at: performance.now(), scale: sc, kind: "muzzle" });
  const q = qualityLevel();
  const n = q === 2 ? 9 : q === 1 ? 6 : 3;
  for (let i = 0; i < n; i++) {
    const a = angle + (Math.random() - 0.5) * 0.85, sp = 90 + Math.random() * 190;
    spawnP({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, z: 27 * sc, vz: 14,
      life: 0, maxLife: 0.55 + Math.random() * 0.7, size: 4 + Math.random() * 6,
      kind: i < 3 ? "fire" : "smoke", color: i < 3 ? "#ffb45a" : "rgba(205,200,188,0.5)" });
  }
  /* smoke ring drifting forward */
  for (let i = 0; i < (q === 0 ? 2 : 5); i++) {
    const a = angle + (i / 5) * Math.PI * 2;
    spawnP({ x: x + Math.cos(angle) * 16, y: y + Math.sin(angle) * 16,
      vx: Math.cos(angle) * 55 + Math.cos(a) * 26, vy: Math.sin(angle) * 55 + Math.sin(a) * 26,
      z: 27 * sc, vz: 9, life: 0, maxLife: 0.9 + Math.random() * 0.5, size: 5,
      kind: "smoke", color: "rgba(215,210,198,0.45)" });
  }
}
function explode(x, y, big, opts) {
  opts = opts || {};
  const kind = opts.kind || (big ? "blast" : "impact");
  rumbleNearby(x, y, big);
  const q = qualityLevel();
  const now = performance.now();
  if (kind === "blast" || kind === "mine" || kind === "barrel" || kind === "special") {
    G.flashes.push({ x, y, z: 30, angle: Math.random() * 6.28, at: now,
      scale: kind === "mine" ? 3.9 : kind === "special" ? 3.2 : big ? 2.6 : 1.5, kind: "blast" });
    G.shockwaves.push({ x, y, at: now, big: !!big || kind === "mine" });
    addScorch(x, y, kind === "mine" ? 74 : kind === "special" ? 58 : big ? 52 : 30);
    if (kind === "mine") sfx.mineBlast(x, y);
    else if (kind === "barrel") sfx.barrelChain(x, y);
    else if (kind === "special") sfx.specialHit(x, y);
    else sfx.explosion(x, y, big);
    if (MP.active && MP.role === "host" && big) mpBroadcast({ t: "ev", kind: "boom", evId: ++MP.evSeq, x: Math.round(x), y: Math.round(y) });
    const p = G.player;
    if (p && !REDUCED_MOTION) {
      const d = dist2(p.x, p.y, x, y);
      if (d < 900) p.shake = Math.min(16, p.shake +
        (kind === "mine" ? 13 : big ? 7 : 3) * (1 - d / 900));
    }
  } else if (kind === "silent") {
    G.flashes.push({ x, y, z: 30, angle: Math.random() * 6.28, at: now, scale: 2.6, kind: "blast" });
    G.shockwaves.push({ x, y, at: now, big: true });
    addScorch(x, y, 52);
  } else if (kind === "dirt" || kind === "wood" || kind === "concrete") {
    sfx.impact(x, y, kind);
    if (kind === "dirt") addScorch(x, y, 15);
  } else {
    sfx.impact(x, y, "concrete");
  }
  const mult = (q === 2 ? 1 : q === 1 ? 0.62 : 0.34) * (kind === "mine" ? 1.7 : 1);
  const fireN = Math.round((big ? 26 : 8) * mult);
  for (let i = 0; i < fireN; i++) {
    const a = Math.random() * Math.PI * 2, sp = 30 + Math.random() * (big ? 240 : 130);
    spawnP({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, z: 16 + Math.random() * 22,
      vz: 40 + Math.random() * 90, life: 0, maxLife: 0.32 + Math.random() * (big ? 0.75 : 0.4),
      size: 4 + Math.random() * (big ? 11 : 6), kind: "fire",
      color: kind === "special" ? ["#e6d8ff", "#a678e8", "#7a4fd0", "#ffffff"][i % 4]
        : ["#ffd76a", "#ff9a3c", "#e85d26", "#c93a22"][i % 4] });
  }
  const smokeN = Math.round((big ? 20 : 6) * mult);
  for (let i = 0; i < smokeN; i++) {
    const a = Math.random() * Math.PI * 2, sp = 14 + Math.random() * (big ? 85 : 45);
    spawnP({ x: x + Math.cos(a) * 10, y: y + Math.sin(a) * 10,
      vx: Math.cos(a) * sp + 9, vy: Math.sin(a) * sp - 5, z: 24 + Math.random() * 26,
      vz: 26 + Math.random() * 42, life: 0, delay: Math.random() * (big ? 0.5 : 0.15),
      maxLife: 1.1 + Math.random() * (big ? 1.9 : 0.8), size: 7 + Math.random() * (big ? 13 : 7),
      kind: "smoke", color: i % 3 ? "rgba(66,62,56,0.55)" : "rgba(112,106,96,0.5)" });
  }
  const debrisN = Math.round((big ? 22 : 9) * mult);
  for (let i = 0; i < debrisN; i++) {
    const a = Math.random() * Math.PI * 2, sp = 70 + Math.random() * (big ? 330 : 190);
    const dirt = kind === "dirt" || i % 2 === 0;
    spawnP({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, z: 12,
      vz: 130 + Math.random() * 230, life: 0, maxLife: 0.55 + Math.random() * 0.75,
      size: 2 + Math.random() * 3.6, kind: dirt ? "dirt" : "spark",
      color: dirt ? "#6b543a" : "#ffd76a" });
  }
  if (kind === "wood") {
    for (let i = 0; i < Math.round(10 * mult); i++) {
      const a = Math.random() * Math.PI * 2, sp = 40 + Math.random() * 130;
      spawnP({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, z: 30, vz: 60,
        life: 0, maxLife: 0.8 + Math.random() * 0.6, size: 3.4, kind: "leaf", color: "#4c6c33" });
    }
  }
}
function floatText(x, y, text, color, size) {
  G.floatTexts.push({ x, y, text, color: color || "#fff", size: size || 15,
    until: performance.now() + 1400 });
}
function resupply(full) {
  /* AP-X is 3-per-life: kits/drops/zone B never refill it mid-life */
  G.ammo.ap = Math.min(AMMO_MAX.ap, G.ammo.ap + (full ? AMMO_MAX.ap : 10));
  G.ammo.he = Math.min(AMMO_MAX.he, G.ammo.he + (full ? AMMO_MAX.he : 5));
  G.ammo.smoke = Math.min(AMMO_MAX.smoke, G.ammo.smoke + (full ? AMMO_MAX.smoke : 3));
  G.mineCount = Math.min(5, G.mineCount + (full ? 5 : 2));
}
const MINE_ARM_MS = 900, MINE_SPOT_R = 460, KIT_PICKUP_R = 64, KIT_RESPAWN_MS = 14000;
/* mines smash instantly, so spawn areas stay mine-free (no spawn camping) */
function mineSpotAllowed(x, y) {
  const spots = [];
  for (const team of ["blue", "red"]) {
    for (const sp of CURMAP.spawns[team] || []) spots.push(sp);
    spots.push(CURMAP.baseCenters[team]);
    spots.push([CURMAP.extract[team].x, CURMAP.extract[team].y]);
  }
  for (const sp of CURMAP.ffaSpawns || []) spots.push(sp);
  for (const sp of CURMAP.ltsSpots || []) spots.push(sp);
  return !spots.some((sp) => dist2(x, y, sp[0], sp[1]) < 270);
}
function deployMine(x, y, t, ownerId) {
  if (craterDist(x, y) < CRATER.killR - 4) return null; /* rim traps yes, pit floor no */
  if (!mineSpotAllowed(x, y)) return null;
  if (G.mines.length > 60) G.mines.shift();
  const now = performance.now();
  G.mines.push({ x, y, team: t, ownerId: ownerId || null, at: now, armAt: now + MINE_ARM_MS, seed: Math.random() * 10 });
  /* dust puff where the mine settles into the dirt */
  for (let i = 0; i < 7; i++) {
    const a = Math.random() * Math.PI * 2;
    spawnP({ x: x + Math.cos(a) * 8, y: y + Math.sin(a) * 8,
      vx: Math.cos(a) * 26, vy: Math.sin(a) * 26, z: 3, vz: 26 + Math.random() * 30,
      life: 0, maxLife: 0.55 + Math.random() * 0.4, size: 6 + Math.random() * 6,
      kind: "dust", color: CURMAP.id === "desert" ? "#d8b078" : "#9a8a6a" });
  }
  return G.mines[G.mines.length - 1];
}
/* drop spot behind the hull that is not inside a building/wall */
function mineDeploySpot(e) {
  const bx = Math.cos(e.hull), by = Math.sin(e.hull);
  for (const d of [52, 44, 36]) {
    const x = e.x - bx * d, y = e.y - by * d;
    if (!pointBlocked(x, y, 10)) return { x, y };
  }
  for (const s of [1, -1]) {
    const x = e.x - by * s * 44, y = e.y + bx * s * 44;
    if (!pointBlocked(x, y, 10)) return { x, y };
  }
  return { x: e.x - bx * 52, y: e.y - by * 52 };
}
const mineFriendly = (m) => MP.active && !MP.settings.teams ? m.ownerId === MP.myId : m.team === G.team;
/* heal-over-time: 60% max HP delivered over ~2.2s with green particles */
function startHealOver(e, frac) {
  const total = Math.round(e.maxHp * (frac || 0.6));
  const remain = e.healOver ? Math.max(0, e.healOver.total - e.healOver.done) : 0;
  e.healOver = { total: total + remain, done: 0, until: performance.now() + 2200, tickAt: 0 };
  return total;
}
function tickHealOver(e, dt, now, isPlayer, visualOnly) {
  const h = e.healOver;
  if (!h) return;
  if (e.hp <= 0 || e.dead) { e.healOver = null; return; }
  const rate = h.total / 2.2;
  const add = Math.min(rate * dt, h.total - h.done, e.maxHp - e.hp);
  if (add > 0) { if (!visualOnly) e.hp += add; h.done += add; }
  if (now >= h.tickAt) {
    h.tickAt = now + 260;
    for (let i = 0; i < 4; i++) {
      const a = Math.random() * Math.PI * 2, r = 12 + Math.random() * 20;
      spawnP({ x: e.x + Math.cos(a) * r, y: e.y + Math.sin(a) * r, vx: 0, vy: 0,
        z: 6, vz: 52 + Math.random() * 36, life: 0, maxLife: 0.7 + Math.random() * 0.4,
        size: 5 + Math.random() * 4, kind: "spark", color: "#8fe063" });
    }
    if (isPlayer) {
      sfx.repairTick();
      floatText(e.x, e.y - 40, "+HP", "#8fe063");
    } else if (dist2(e.x, e.y, G.player.x, G.player.y) < 700) {
      floatText(e.x, e.y - 34, "✚", "#8fe063");
    }
  }
  if (h.done >= h.total - 0.5 || now > h.until + 400 || e.hp >= e.maxHp) e.healOver = null;
}
/* schedule a replacement repair station; ghost + timer show meanwhile */
function scheduleKitRespawn(now) {
  G.kitRespawns = G.kitRespawns || [];
  const occupied = (x, y) => G.kits.some((k) => dist2(k.x, k.y, x, y) < 60) ||
    G.kitRespawns.some((k) => dist2(k.x, k.y, x, y) < 60);
  const free = KIT_SPOTS.filter((s) => !occupied(s[0], s[1]));
  const spot = free.length ? free[Math.floor(Math.random() * free.length)]
    : KIT_SPOTS[Math.floor(Math.random() * KIT_SPOTS.length)];
  G.kitRespawns.push({ x: spot[0], y: spot[1], at: now + KIT_RESPAWN_MS, from: now });
}
function processKitRespawns(now) {
  G.kitRespawns = G.kitRespawns || [];
  for (let i = G.kitRespawns.length - 1; i >= 0; i--) {
    if (now >= G.kitRespawns[i].at) {
      const r = G.kitRespawns.splice(i, 1)[0];
      G.kits.push({ id: Date.now() + Math.random(), x: r.x, y: r.y, at: now });
    }
  }
  if (G.kits.length + G.kitRespawns.length < 3) scheduleKitRespawn(now);
}
function tryDeployMine() {
  if (MP.active) { mpRequestMine(); return; }
  const p = G.player;
  if (!p || p.dead || G.endState) return;
  if (G.mineCount <= 0) { say("No landmines left — resupply from a drop or repair kit."); return; }
  const now = performance.now();
  if (now < (p.mineCdUntil || 0)) {
    say("💣 Mine planter cooling down — " + ((p.mineCdUntil - now) / 1000).toFixed(1) + "s."); return;
  }
  if (activeMinesOf("player") >= TAC.mineActive) {
    say("💣 Max " + TAC.mineActive + " mines planted at once — one must detonate first."); return;
  }
  const spot = mineDeploySpot(p);
  if (!mineSpotAllowed(spot.x, spot.y)) {
    say("🚫 Too close to a spawn point — mines can't be planted there."); return;
  }
  if (craterDist(spot.x, spot.y) < CRATER.killR - 4) {
    say("🚫 That would drop straight into the crater."); return;
  }
  G.mineCount--;
  p.mineCdUntil = now + TAC.mineCd;
  sfx.mineDeploy();
  deployMine(spot.x, spot.y, G.team, "player");
  say("💣 Landmine deployed (" + G.mineCount + " left, " + activeMinesOf("player") + "/" + TAC.mineActive +
    " planted) — arming… an enemy that drives over it is smashed instantly and nearby tanks get blasted back; yours won't trigger it.");
}
function dropKit(x, y) {
  if (craterDist(x, y) < CRATER.r + 50) { /* never drop a kit into the pit */
    const a = Math.atan2(y - CRATER.y, x - CRATER.x);
    x = CRATER.x + Math.cos(a) * (CRATER.r + 70);
    y = CRATER.y + Math.sin(a) * (CRATER.r + 70);
  }
  G.kits.push({ id: Date.now() + Math.random(), x: clamp(x, 60, WORLD.w - 60), y: clamp(y, CURMAP.kitMinY, WORLD.h - 60), at: performance.now() });
  if (G.kits.length > 9) G.kits.splice(0, G.kits.length - 9);
}
function hurtPlayer(rawDmg, attackerTeam, crit, fromX, fromY, opts) {
  const p = G.player, now = performance.now();
  if (p.dead || G.endState) return false;
  opts = opts || {};
  const crater = !!opts.crater;
  const instant = !!opts.instant || crater; /* landmine / crater: smashes at once */
  if (!instant && now < p.protectUntil) return false;
  let dmg;
  if (instant) {
    dmg = p.hp; /* ignores armour, HP pool and spawn shield */
    if (!crater) { p.tossAt = now; p.tossDir = Math.random() < 0.5 ? -1 : 1; }
    p.shake = Math.min(16, p.shake + 13);
  } else if (opts.special) {
    dmg = Math.floor(p.hp / 2); /* AP-X: exactly 50% of CURRENT HP (1 HP -> 0, never self-kills) */
  } else {
    dmg = rawDmg * armorMult();
    if (G.mode === "domination" && G.zoneState[0] && G.zoneState[0].owner === G.team) dmg *= 0.8;
    dmg = Math.max(1, Math.min(300, Math.round(dmg)));
  }
  interruptRepair(p); /* any hit breaks a track repair */
  if (opts.attackerId) { p.lastHitBy = opts.attackerId; p.lastHitAt = now; }
  p.hp -= dmg;
  p.shake = Math.min(10, p.shake + (REDUCED_MOTION ? 1.5 : 5));
  if (fromX != null) { G.hitDirAngle = Math.atan2(fromY - p.y, fromX - p.x); G.hitDirUntil = now + 1500; G.hitCrit = !!crit; }
  G.dmgFlashUntil = now + 420;
  sfx.hit(crit);
  floatText(p.x, p.y - 30, crater ? "☠ CRATER!" : opts.instant ? "💣 MINE — INSTANT KO!" :
    opts.special ? "🟣 AP-X -" + dmg + " (50% HP)" :
    "-" + dmg + (crit ? " CRIT!" : ""), instant || crit ? "#ff8a5c" : opts.special ? "#d9c2ff" : "#ffd9a8",
    instant ? 21 : crit ? 18 : 15);
  if (p.hp <= 0) {
    p.hp = 0; p.dead = true; p.respawnIn = 3; G.deaths++;
    rumbleKnockout();
    if (!crater) explode(p.x, p.y, true);
    if (G.mode === "classic" && attackerTeam) G.score[attackerTeam]++;
    p.deathCause = crater ? "crater" : opts.instant ? "mine" : "shell";
    if (G.playerCarrying) {
      G.playerCarrying = false;
      const c = G.crates.find((cr) => cr.state === "carried" && cr.carrier === "player");
      if (c) {
        c.state = "dropped"; c.carrier = "";
        if (crater) {
          const a = Math.atan2(p.y - CRATER.y, p.x - CRATER.x);
          c.x = CRATER.x + Math.cos(a) * (CRATER.r + 60);
          c.y = CRATER.y + Math.sin(a) * (CRATER.r + 60);
        } else { c.x = p.x; c.y = p.y; }
      }
      say("You dropped the gold crate!");
    }
    killFeedPush(crater ? "☠ CRATER KILL — you fell into the pit" +
        (opts.attackerName ? " (shoved by " + opts.attackerName + ")" : "") :
      opts.instant ? "💣 MINE KILL — your tank was smashed" :
      "☠ Your tank was knocked out", crater ? "crater" : opts.instant);
    pingAt(p.x, p.y, "#ff5040");
    say(crater ? "☠ Into the crater! Respawn in exactly 3.0s at a safe spawn." :
      opts.instant ? "💣 You drove over a landmine — smashed instantly!" : "Your tank was knocked out!");
    if (G.mode === "lts") endMatch(false, "Eliminated", crater
      ? "You fell into the central crater — no respawns in Last Tank Standing."
      : "Your tank was knocked out — no respawns in Last Tank Standing.");
    else if (G.mode === "survival") {
      const reached = Math.max(1, G.wave);
      profile.bestWave = Math.max(profile.bestWave, reached);
      profile.survivalRuns.push({ wave: reached, at: new Date().toISOString().slice(0, 10) });
      profile.survivalRuns = profile.survivalRuns.slice(-12);
      saveProfile();
      gainXp(reached * 15);
      endMatch(false, "Wave " + reached + " — overrun",
        "You survived to wave " + reached + " with " + G.survivalKills + " knockouts. Best wave: " + profile.bestWave + ".");
    } else if (G.mode === "boss") {
      G.bossLives--;
      if (G.bossLives <= 0) endMatch(false, "Crushed by Maus Prime", "The Landkreuzer still stands. Flank it and hit the glowing rear engine.");
      else say(G.bossLives + (G.bossLives === 1 ? " life" : " lives") + " left against the boss!");
    }
    return true;
  }
  rumbleHit(dmg, crit);
  return false;
}
function damageBot(bot, dmg, byPlayer, attackerTeam, opts) {
  if (bot.hp <= 0) return false;
  opts = opts || {};
  const crater = !!opts.crater;
  const instant = !!opts.instant || crater; /* landmine / crater: smashes at once */
  if (!instant && performance.now() < bot.protectUntil) return false;
  if (instant) {
    dmg = bot.hp;
    if (!crater) {
      bot.tossAt = performance.now();
      bot.tossDir = Math.random() < 0.5 ? -1 : 1;
    }
    floatText(bot.x, bot.y - 44, crater ? "☠ CRATER!" : "💣 MINE — INSTANT KO!", "#ff8a5c", 20);
  } else if (opts.special) {
    dmg = Math.floor(bot.hp / 2); /* AP-X: exactly 50% of CURRENT HP */
    floatText(bot.x, bot.y - 44, "🟣 AP-X -" + dmg, "#d9c2ff", 18);
  }
  interruptRepair(bot);
  if (opts.attackerId) { bot.lastHitBy = opts.attackerId; bot.lastHitAt = performance.now(); }
  bot.hp -= dmg;
  if (bot.hp > 0) {
    if (bot.boss) checkBossPhase(bot);
    return false;
  }
  bot.hp = 0; bot.respawnIn = crater ? 3 : 5; /* crater respawn: exactly 3.0s */
  bot.deathCause = crater ? "crater" : opts.instant ? "mine" : "shell";
  if (!crater) explode(bot.x, bot.y, true, instant ? { kind: "mine" } : undefined);
  pingAt(bot.x, bot.y, instant ? "#ff5040" : "#ffd76a");
  dropKit(bot.x + 40, bot.y + 30);
  if (G.mode === "classic" && attackerTeam) G.score[attackerTeam]++;
  if (G.mode === "survival" && bot.team === G.enemy) G.survivalKills++;
  if (bot.carrying) {
    bot.carrying = false;
    const c = G.crates.find((cr) => cr.state === "carried" && cr.carrier === bot.id);
    if (c) {
      c.state = "dropped"; c.carrier = "";
      if (crater) {
        const a = Math.atan2(bot.y - CRATER.y, bot.x - CRATER.x);
        c.x = CRATER.x + Math.cos(a) * (CRATER.r + 60);
        c.y = CRATER.y + Math.sin(a) * (CRATER.r + 60);
      } else { c.x = bot.x; c.y = bot.y; }
    }
  }
  if (byPlayer) {
    G.hitMarkerUntil = performance.now() + 350; G.hitMarkerKill = true;
    if (bot.team !== G.team || G.mode === "lts")
      onPlayerKill(bot.name, { mine: !!opts.instant, crater, special: !!opts.special,
        x: bot.x, y: bot.y,
        dist: G.player ? dist2(G.player.x, G.player.y, bot.x, bot.y) : 0 });
    say(crater ? "☠ CRATER KILL — " + bot.name + " went into the pit!" :
      opts.instant ? "💣 MINE KILL — " + bot.name + " smashed!" :
      "💥 You knocked out " + bot.name + "!");
  } else {
    killFeedPush((crater ? "☠ CRATER KILL — " : opts.instant ? "💣 MINE KILL — " : "💥 ") +
      bot.name + " was knocked out" +
      (crater && opts.attackerName ? " (shoved by " + opts.attackerName + ")" : ""),
      crater ? "crater" : opts.instant);
    pingAt(bot.x, bot.y, instant ? "#ff5040" : "#ffd76a");
    if (bot.team === G.team && G.mode !== "lts") say(bot.name + " was knocked out!");
  }
  if (bot.boss) {
    gainXp(300); unlock("boss-slayer");
    endMatch(true, "Boss destroyed!", CURMAP.id === "desert"
      ? "Maus Prime is a burning wreck in the sand. The desert is yours, Commander."
      : "Maus Prime is a burning wreck. Normandy is yours, Commander.");
  }
  return true;
}
function checkBossPhase(bot) {
  const frac = bot.hp / bot.maxHp;
  const phase = frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3;
  if (phase !== bot.phase) {
    bot.phase = phase;
    showBanner("⚠ Maus Prime phase " + phase + (phase === 2 ? " — escorts incoming, burst fire!" : " — enraged! Faster, harder hits!"));
    const summons = bot.summonAt.filter((t) => frac <= t);
    bot.summonAt = bot.summonAt.filter((t) => frac > t);
    for (let i = 0; i < summons.length * 2; i++) {
      G.bots.push(mkBot(G.enemy, i + 1, { x: bot.x + (i ? 260 : -260), y: bot.y + (i ? 180 : -180) }, { name: "Escort " + (i + 1) }));
    }
  }
}
function damageObstacle(oi, dmg, byPlayer, opts) {
  if (G.destroyedObstacles.has(oi)) return;
  if (!SOLID_KINDS.has(OBSTACLES[oi].kind)) return; /* craters/trenches/dunes can't be destroyed */
  G.obstacleHp[oi] -= dmg;
  if (G.obstacleHp[oi] <= 0) {
    G.destroyedObstacles.add(oi);
    const o = OBSTACLES[oi];
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
    explode(cx, cy, true);
    if (byPlayer) {
      G.matchDestroyed++;
      say("🏚 " + o.kind[0].toUpperCase() + o.kind.slice(1) + " destroyed!");
      if (G.matchDestroyed >= 5) unlock("demolition");
      gainXp(8);
    }
    if (o.kind === "fueltank") {
      /* refinery fuel tanks chain-explode into neighbours, barrels and tanks */
      say("🔥 Fuel tank detonated!");
      explode(cx, cy, true, { kind: "barrel" });
      if (MP.active) mpAreaDamage(cx, cy, 175, 260, opts && opts.attackerId, false);
      else areaDamage(cx, cy, 175, 260, byPlayer, (opts && opts.team) || G.team, { attackerId: opts && opts.attackerId });
    }
  }
}
function damageTree(ti, dmg, byPlayer) {
  if (G.destroyedTrees.has(ti)) return;
  G.treeHp[ti] -= dmg;
  if (G.treeHp[ti] <= 0) {
    G.destroyedTrees.add(ti);
    explode(TREES[ti].x, TREES[ti].y, false);
    if (byPlayer) {
      G.matchDestroyed++;
      if (G.matchDestroyed >= 5) unlock("demolition");
    }
  }
}
function damageStructure(st, dmg, byPlayer, attackerTeam) {
  if (st.hp <= 0) return;
  st.hp -= dmg;
  if (st.hp > 0) return;
  st.hp = 0;
  explode(st.x + st.w / 2, st.y + st.h / 2, true);
  if (byPlayer) {
    G.matchDestroyed++;
    if (G.matchDestroyed >= 5) unlock("demolition");
    gainXp(25);
  }
  if (MP.active) mpFeed("💥 " + st.team.toUpperCase() + " " + st.label + " destroyed!");
  else say("💥 " + st.team.toUpperCase() + " " + st.label + " destroyed!");
  if (G.mode === "base" && st.kind === "command") {
    if (st.team === G.enemy) endMatch(true, "Victory!", "The enemy command centre is rubble.");
    else endMatch(false, "Defeat", "Your command centre has fallen.");
  }
  if (G.mode === "base" && st.kind === "depot") say(st.team.toUpperCase() + " shells now do 15% less damage (ammo depot gone).");
  if (G.mode === "base" && st.kind === "radar") say(st.team.toUpperCase() + " radar is down — their minimap spotting is crippled.");
}
function explodeBarrel(barrel, byPlayer, team) {
  if (barrel.dead) return;
  barrel.dead = true;
  explode(barrel.x, barrel.y, true, { kind: "barrel" });
  areaDamage(barrel.x, barrel.y, 130, 190, byPlayer, team);
}
function areaDamage(x, y, radius, dmg, byPlayer, team, opts) {
  opts = opts || {};
  const attackerId = opts.attackerId || (byPlayer ? "player" : null);
  const p = G.player;
  if (!p.dead && dist2(p.x, p.y, x, y) < radius && team !== G.team) {
    const dp = dist2(p.x, p.y, x, y);
    applyKnockback(p, x, y, 260 * (1 - dp / radius) + 50, attackerId);
    hurtPlayer(dmg * (1 - dp / (radius * 1.6)), team, false, x, y, { attackerId });
  }
  for (const bot of G.bots) {
    if (bot.hp <= 0) continue;
    const d = dist2(bot.x, bot.y, x, y);
    if (d < radius && (bot.team !== team || G.mode === "lts")) {
      applyKnockback(bot, x, y, 260 * (1 - d / radius) + 50, attackerId);
      damageBot(bot, dmg * (1 - d / (radius * 1.6)), byPlayer, team, { attackerId });
    }
  }
  for (const st of G.structures) {
    if (st.hp > 0 && dist2(st.x + st.w / 2, st.y + st.h / 2, x, y) < radius + 40) {
      damageStructure(st, dmg * 0.8, byPlayer, team);
    }
  }
  for (let oi = 0; oi < OBSTACLES.length; oi++) {
    const o = OBSTACLES[oi];
    if (!G.destroyedObstacles.has(oi) && dist2(o.x + o.w / 2, o.y + o.h / 2, x, y) < radius + Math.max(o.w, o.h) / 2) {
      damageObstacle(oi, dmg * 0.7, byPlayer, { team });
    }
  }
  for (const b of G.barrels) {
    if (!b.dead && dist2(b.x, b.y, x, y) < radius && (b.x !== x || b.y !== y)) {
      setTimeout(() => explodeBarrel(b, byPlayer, team), 90);
    }
  }
  for (const tr of G.trucks) {
    if (tr.hp > 0 && !tr.done && team !== G.team && dist2(tr.x, tr.y, x, y) < radius) tr.hp -= dmg * 0.8;
  }
}
function smokeRadius(sm, now) {
  now = now || performance.now();
  if (sm.kind !== "grenade") return sm.r;
  const age = (now - (sm.born || now)) / 1000;
  const grow = clamp(age / 0.9, 0, 1);
  const remain = (sm.until - now) / 1000;
  const fade = clamp(remain / 1.6, 0.35, 1);
  return (44 + (TAC.smokeR - 44) * (grow * grow * (3 - 2 * grow))) * fade;
}
function inSmoke(x, y) {
  const now = performance.now();
  return G.smokes.some((sm) => sm.until > now && dist2(sm.x, sm.y, x, y) < smokeRadius(sm, now));
}

/* ---------- tactical kit: crater / smoke grenade / AP-X / tracks ----------
   Exact values: smoke grenade 12s cooldown, 7.5s cloud r135; mine 4s
   cooldown, max 5 planted, instant KO + nearby knockback; AP-X 3/life,
   8s cooldown, removes floor(currentHP/2); track shot 10s cooldown;
   track repair exactly 3.0s stationary, hit/move interrupts; crater
   respawn exactly 3.0s. */
const TAC = { smokeCd: 12000, smokeDur: 7500, smokeR: 135, mineCd: 4000,
  mineActive: 5, specialCd: 8000, trackCd: 10000, repairSecs: 3, respawnSecs: 3 };
function tacInit(e) {
  e.trackBroken = false; e.trackSide = 1; e.trackBrokenAt = 0;
  e.repairing = false; e.repairT = 0;
  e.smokeCdUntil = 0; e.specialCdUntil = 0; e.trackCdUntil = 0; e.mineCdUntil = 0;
  e.trackArmed = false; e.falling = false; e.fallT = 0; e.deathCause = null;
  e.lastHitBy = null; e.lastHitAt = 0; e.lastPushBy = null; e.lastPushAt = 0;
  e.kx = 0; e.ky = 0;
  return e;
}
function tacReset(e) { return tacInit(e); }
function applyKnockback(e, fromX, fromY, power, attackerId) {
  if (!e || e.hp <= 0 || e.dead || e.falling) return;
  let dx = e.x - fromX, dy = e.y - fromY;
  const d = Math.hypot(dx, dy);
  if (d < 1) { dx = Math.cos(e.hull || 0); dy = Math.sin(e.hull || 0); }
  else { dx /= d; dy /= d; }
  const mass = e.boss ? 0.16 : e.elite ? 0.65 : 1;
  e.kx = (e.kx || 0) + dx * power * mass;
  e.ky = (e.ky || 0) + dy * power * mass;
  const sp = Math.hypot(e.kx, e.ky);
  if (sp > 360) { e.kx *= 360 / sp; e.ky *= 360 / sp; }
  if (attackerId) { e.lastPushBy = attackerId; e.lastPushAt = performance.now(); }
}
function trackZone(e, x, y) {
  const fx = Math.cos(e.hull), fy = Math.sin(e.hull);
  const rx = x - e.x, ry = y - e.y;
  const lon = rx * fx + ry * fy;
  const lat = -rx * fy + ry * fx;
  const sc = e.boss ? 2.25 : (e.scale || 1);
  return { zone: Math.abs(lat) > 13 * sc && Math.abs(lat) < 32 * sc && Math.abs(lon) < 38 * sc,
    side: lat >= 0 ? 1 : -1, lon, lat };
}
function breakTrack(e, side, byPlayer) {
  if (!e || e.hp <= 0 || e.dead || e.trackBroken) return false;
  e.trackBroken = true; e.trackSide = side || 1;
  e.trackBrokenAt = performance.now();
  e.repairing = false; e.repairT = 0;
  e.speed = 0;
  sfx.trackBreak(e.x, e.y);
  floatText(e.x, e.y - 46, "⛓ TRACK DESTROYED", "#ffb45a", 17);
  for (let i = 0; i < 16; i++) {
    const a = Math.random() * Math.PI * 2, sp = 60 + Math.random() * 190;
    spawnP({ x: e.x, y: e.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, z: 8,
      vz: 60 + Math.random() * 150, life: 0, maxLife: 0.4 + Math.random() * 0.5,
      size: 2.4 + Math.random() * 2.6, kind: "spark", color: i % 2 ? "#ffd76a" : "#ff9a3c" });
  }
  if (e === G.player) {
    say("⛓ Your track is destroyed — you cannot move. Press R / X / REPAIR to repair (3.0s, standing still; a hit interrupts). Turret and gun still work!");
    rumbleHit(60, true);
  } else if (byPlayer) {
    say("⛓ Track destroyed on " + (e.name || "enemy") + " — it cannot move until repaired!");
    gainXp(10);
  }
  return true;
}
function interruptRepair(e) {
  if (!e || !e.repairing) return;
  e.repairing = false; e.repairT = 0;
  if (e === G.player) {
    sfx.repairInterrupt();
    floatText(e.x, e.y - 48, "🔧 REPAIR INTERRUPTED", "#ff8a5c", 16);
    say("🔧 Track repair interrupted — press R / X / REPAIR to restart the 3.0s repair.");
  }
}
function startTrackRepair(e, isPlayer) {
  if (!e || e.hp <= 0 || e.dead || !e.trackBroken || e.repairing) return false;
  if (performance.now() < e.trackBrokenAt + 350) return false;
  e.repairing = true; e.repairT = 0; e._repairTickAt = 0;
  e.speed = 0; e.kx = 0; e.ky = 0;
  if (isPlayer) {
    sfx.repairStart();
    say("🔧 Repairing tracks… stay still for 3.0s (driving or taking a hit interrupts).");
  }
  return true;
}
function tickTrackRepair(e, dt, now, isPlayer) {
  if (!e || !e.repairing) return;
  if (e.hp <= 0 || e.dead) { e.repairing = false; e.repairT = 0; return; }
  e.repairT += dt;
  if (now >= (e._repairTickAt || 0)) {
    e._repairTickAt = now + 480;
    if (isPlayer) sfx.repairTick();
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2;
      spawnP({ x: e.x + Math.cos(a) * 22, y: e.y + Math.sin(a) * 22, vx: 0, vy: 0,
        z: 6, vz: 40 + Math.random() * 40, life: 0, maxLife: 0.45,
        size: 2.6, kind: "spark", color: "#a8e063" });
    }
  }
  if (e.repairT >= TAC.repairSecs) {
    e.trackBroken = false; e.repairing = false; e.repairT = 0;
    floatText(e.x, e.y - 46, "⛓ TRACKS REPAIRED", "#a8e063", 16);
    if (isPlayer) { sfx.repairDone(); say("⛓ Tracks repaired — full mobility restored!"); }
    return true;
  }
  return false;
}
function throwSmokeGrenade(e, angle, dist, team, ownerId) {
  const d = clamp(dist || 380, 170, 560);
  const tx = clamp(e.x + Math.cos(angle) * d, 40, WORLD.w - 40);
  const ty = clamp(e.y + Math.sin(angle) * d, 40, WORLD.h - 40);
  const g = { sx: e.x, sy: e.y, x: e.x, y: e.y, z: 36, tx, ty,
    t: 0, dur: clamp(d / 430, 0.55, 1.25), team, ownerId: ownerId || null };
  G.grenades.push(g);
  sfx.smokeThrow(e.x, e.y);
  return g;
}
function updateGrenades(dt, now) {
  for (let i = G.grenades.length - 1; i >= 0; i--) {
    const g = G.grenades[i];
    g.t += dt;
    const k = clamp(g.t / g.dur, 0, 1);
    g.x = g.sx + (g.tx - g.sx) * k;
    g.y = g.sy + (g.ty - g.sy) * k;
    g.z = 36 + Math.sin(k * Math.PI) * (80 + Math.hypot(g.tx - g.sx, g.ty - g.sy) * 0.2);
    if (qualityLevel() > 0 && Math.random() < 0.7) {
      spawnP({ x: g.x, y: g.y, vx: 0, vy: 0, z: g.z, vz: 0, life: 0,
        maxLife: 0.4, size: 3, kind: "trail", color: "rgba(220,220,214,0.5)" });
    }
    if (k >= 1) {
      G.grenades.splice(i, 1);
      if (!g.visualOnly) {
        G.smokes.push({ x: g.tx, y: g.ty, r: 44, born: now,
          until: now + TAC.smokeDur, kind: "grenade", team: g.team, ownerId: g.ownerId });
        sfx.smokePop(g.tx, g.ty);
        sfx.smokeHiss(g.tx, g.ty);
        for (let j = 0; j < 14; j++) {
          const a = Math.random() * Math.PI * 2, rr = Math.random() * 46;
          spawnP({ x: g.tx + Math.cos(a) * rr, y: g.ty + Math.sin(a) * rr,
            vx: Math.cos(a) * 34, vy: Math.sin(a) * 34, z: 14 + Math.random() * 30,
            vz: 22 + Math.random() * 30, life: 0, maxLife: 1.4 + Math.random(),
            size: 12 + Math.random() * 14, kind: "smoke", color: "rgba(196,198,192,0.6)" });
        }
      }
    }
  }
}
function activeMinesOf(ownerId) {
  return G.mines.filter((m) => m.ownerId === ownerId).length;
}
function mineBlastKnockback(m, victim) {
  const all = [G.player, ...G.bots];
  for (const e of all) {
    if (!e || e === victim || e.hp <= 0 || e.dead) continue;
    const d = dist2(e.x, e.y, m.x, m.y);
    if (d < 155) applyKnockback(e, m.x, m.y, 310 * (1 - d / 155) + 60, m.ownerId);
  }
}
function selectAmmo(type) {
  if (!AMMO_MAX[type]) return;
  G.ammoType = type;
  sfx.ammoSwitch();
  const label = type === "special" ? "AP-X (50% of current HP, " + G.ammo.special + " left)" : type.toUpperCase();
  say("Ammo: " + label + " (" + G.ammo[type] + " shells)");
  updateHud(true);
}
function cycleAmmo() {
  const order = ["ap", "he", "smoke", "special"];
  selectAmmo(order[(order.indexOf(G.ammoType) + 1) % order.length]);
}
function tryThrowSmoke() {
  if (MP.active) { mpRequestSmoke(); return; }
  const p = G.player, now = performance.now();
  if (!p || p.dead || G.endState) return;
  if (now < p.smokeCdUntil) {
    say("💨 Smoke grenade recharging — " + ((p.smokeCdUntil - now) / 1000).toFixed(1) + "s."); return;
  }
  p.smokeCdUntil = now + TAC.smokeCd;
  throwSmokeGrenade(p, p.turret, G.aimDist, G.team, "player");
  say("💨 Smoke grenade away — thick cloud for ~7.5s blocks sight, lock and spotting.");
}
function tryToggleTrack() {
  const p = G.player, now = performance.now();
  if (!p || p.dead || G.endState) return;
  if (p.trackArmed) { p.trackArmed = false; say("⛓ Track shot disarmed."); updateHud(true); return; }
  if (MP.active && MP.role === "guest" && MP.localCd &&
      MP.localCd.trackCdRemain - (now - MP.localCd.at) > 0) {
    say("⛓ Track shot recharging — " +
      ((MP.localCd.trackCdRemain - (now - MP.localCd.at)) / 1000).toFixed(1) + "s."); return;
  }
  if (!MP.active && now < p.trackCdUntil) {
    say("⛓ Track shot recharging — " + ((p.trackCdUntil - now) / 1000).toFixed(1) + "s."); return;
  }
  if (G.ammoType === "smoke") { say("⛓ Track shot needs AP, HE or AP-X — smoke shells can't break tracks."); return; }
  p.trackArmed = true;
  sfx.ammoSwitch();
  say("⛓ TRACK SHOT armed — next shell aims for the track zone (10s cooldown after firing). T / RB to cancel.");
  updateHud(true);
}
function tryStartRepair() {
  const p = G.player;
  if (!p || p.dead || G.endState) return false;
  if (MP.active) { mpRequestRepair(); return true; }
  if (!p.trackBroken) return false;
  return startTrackRepair(p, true);
}
function craterCredit(e, now) {
  if (e.lastPushBy && now - e.lastPushAt < 4000) return e.lastPushBy;
  if (e.lastHitBy && now - e.lastHitAt < 6000) return e.lastHitBy;
  return null;
}
function soloCraterKillPlayer(now) {
  const p = G.player;
  if (!p || p.dead || p.hp <= 0 || p.falling || G.endState) return;
  if (!inCraterKill(p.x, p.y)) return;
  const creditId = craterCredit(p, now);
  const bot = G.bots.find((b) => b.id === creditId);
  p.falling = true; p.fallT = 0.85;
  sfx.craterFall(p.x, p.y);
  explode(p.x, p.y, false, { kind: "dirt" });
  hurtPlayer(p.hp, bot ? bot.team : G.enemy, false, CRATER.x, CRATER.y,
    { crater: true, attackerId: creditId, attackerName: bot ? bot.name : null });
  p.respawnIn = TAC.respawnSecs;
}
function soloCraterKillBot(bot, now) {
  if (!bot || bot.hp <= 0 || bot.falling || G.endState) return;
  if (!inCraterKill(bot.x, bot.y)) return;
  const creditId = craterCredit(bot, now);
  const byPlayer = creditId === "player";
  const attacker = G.bots.find((b) => b.id === creditId);
  const attackerTeam = byPlayer ? G.team : attacker ? attacker.team
    : (bot.team === "blue" ? "red" : "blue");
  bot.falling = true; bot.fallT = 0.85;
  sfx.craterFall(bot.x, bot.y);
  explode(bot.x, bot.y, false, { kind: "dirt" });
  damageBot(bot, bot.hp, byPlayer, attackerTeam,
    { crater: true, attackerId: creditId, attackerName: attacker ? attacker.name : null });
  bot.respawnIn = TAC.respawnSecs;
}
function updateTacticalSolo(dt, now) {
  updateGrenades(dt, now);
  soloCraterKillPlayer(now);
  for (const bot of G.bots) soloCraterKillBot(bot, now);
  const p = G.player;
  if (p) {
    tickTrackRepair(p, dt, now, true);
    if (p.falling) { p.fallT -= dt; if (p.fallT <= 0) p.falling = false; }
    if (p.trackBroken && !p.dead && now >= (p._sparkAt || 0)) {
      p._sparkAt = now + 420;
      spawnP({ x: p.x, y: p.y, vx: (Math.random() - 0.5) * 90, vy: (Math.random() - 0.5) * 90,
        z: 8, vz: 70, life: 0, maxLife: 0.4, size: 2.6, kind: "spark", color: "#ffb45a" });
    }
  }
  for (const bot of G.bots) {
    if (bot.hp > 0 && bot.trackBroken && !bot.repairing &&
        now > bot.trackBrokenAt + 1200) startTrackRepair(bot, false);
    tickTrackRepair(bot, dt, now, false);
    if (bot.falling) { bot.fallT -= dt; if (bot.fallT <= 0) bot.falling = false; }
    if (bot.hp > 0 && bot.trackBroken && now >= (bot._sparkAt || 0)) {
      bot._sparkAt = now + 500;
      spawnP({ x: bot.x, y: bot.y, vx: (Math.random() - 0.5) * 80, vy: (Math.random() - 0.5) * 80,
        z: 8, vz: 60, life: 0, maxLife: 0.4, size: 2.4, kind: "spark", color: "#ffb45a" });
    }
  }
  for (const tr of G.trucks) { /* trucks never drive into the pit */
    if (tr.hp > 0 && !tr.done && craterDist(tr.x, tr.y) < CRATER.r + 24) {
      const a = Math.atan2(tr.y - CRATER.y, tr.x - CRATER.x);
      tr.x = CRATER.x + Math.cos(a) * (CRATER.r + 26);
      tr.y = CRATER.y + Math.sin(a) * (CRATER.r + 26);
    }
  }
}

/* ---------- player update ---------- */
function findAssist(refAngle, cone, now) {
  if (!settings.aimAssist) return null;
  const p = G.player;
  let best = null, bestScore = Infinity;
  const assistRange = (G.weather === "sandstorm" ? 470 : G.weather === "fog" ? 560 : G.weather === "rain" ? 760 : G.weather === "dust" ? 700 : 900)
    + Math.max(0, elevationAt(p.x, p.y)) * 7; /* high ground: longer lock range */
  for (const b of G.bots) {
    if (b.hp <= 0) continue;
    if (mpAllyView(b)) continue;
    const dist = dist2(p.x, p.y, b.x, b.y);
    if (dist > assistRange || dist < 40) continue;
    if (b.hidden && dist > 210) continue; /* hidden in cover: no lock */
    if (inSmoke(b.x, b.y)) continue;
    const diff = angleDiff(refAngle, Math.atan2(b.y - p.y, b.x - p.x));
    if (Math.abs(diff) > cone) continue;
    if (!lineOfSight(p.x, p.y, b.x, b.y, true)) continue;
    const leadT = (dist / G.tank.shellSpeed) * 0.9;
    const lx = b.x + b.vx * leadT, ly = b.y + b.vy * leadT;
    const leadDiff = angleDiff(refAngle, Math.atan2(ly - p.y, lx - p.x));
    const score = Math.abs(diff) + dist / 20000 - (b.id === G.lockId ? 0.09 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = { id: b.id, x: lx, y: ly, name: b.name, dist, diff: leadDiff, boss: b.boss };
    }
  }
  return best;
}
function updatePlayer(dt, now, inp) {
  const p = G.player, tank = G.tank;
  if (p.dead) {
    if (!G.endState) {
      p.respawnIn -= dt;
      if (p.respawnIn <= 0) {
        if (G.mode === "lts" || G.mode === "survival" || (G.mode === "boss" && G.bossLives <= 0)) p.respawnIn = 999;
        else respawnPlayer();
      }
    }
    return;
  }
  const padDriveX = inp ? inp.driveX : 0, padDriveY = inp ? inp.driveY : 0;
  const padAimX = inp ? inp.aimX : 0, padAimY = inp ? inp.aimY : 0;
  const padFire = inp ? inp.fire : false, padBoost = inp ? inp.boost : false;
  const boost = (keys.has("ShiftLeft") || keys.has("ShiftRight") || padBoost ? 1.35 : 1)
    * engineMult() * (G.playerCarrying ? 0.82 : 1) * (G.weather === "rain" ? 0.94 : 1)
    * terrainFactor(p.x, p.y) * slopeFactor(p.x, p.y, p.hull);
  const prevPX = p.x, prevPY = p.y;
  const driveIntent = (joy.active && Math.hypot(joy.x, joy.y) > 0.12) ||
    keys.has("KeyW") || keys.has("KeyS") || keys.has("KeyA") || keys.has("KeyD") ||
    Math.abs(padDriveX) > 0.18 || Math.abs(padDriveY) > 0.18;
  if (p.repairing && driveIntent) interruptRepair(p); /* must stay still */
  const immobilized = p.trackBroken || p.repairing;
  if (joy.active && Math.hypot(joy.x, joy.y) > 0.12) {
    /* joystick picks a heading; the tracks drive the hull there —
       no more sideways sliding along the stick direction */
    const want = G.chaseAngle + Math.atan2(joy.x, -joy.y);
    driveStep(p, tank, dt, { boost, joyWant: want,
      joyMag: immobilized ? 0 : Math.min(1, Math.hypot(joy.x, joy.y)) });
  } else {
    const throttle = immobilized ? 0 :
      clamp(((keys.has("KeyW") ? 1 : 0) - (keys.has("KeyS") ? 1 : 0)) - padDriveY, -1, 1);
    const turnIn = immobilized ? 0 :
      clamp(((keys.has("KeyD") ? 1 : 0) - (keys.has("KeyA") ? 1 : 0)) + padDriveX, -1, 1);
    driveStep(p, tank, dt, { boost, throttle, turn: turnIn });
  }
  driveCollide(p, dt, prevPX, prevPY); /* tank-tank separation runs after all movement */
  /* turret aim with strong assist */
  const settleRange = (dist) => {
    if (now < G.rangeOverrideUntil) return;
    const want = clamp(dist, 170, 820);
    G.aimDist += (want - G.aimDist) * Math.min(1, dt * 5.5);
  };
  let aimAngle = null;
  const arrowTurn = (keys.has("ArrowRight") ? 1 : 0) - (keys.has("ArrowLeft") ? 1 : 0);
  if (keys.has("ArrowUp")) { G.aimDist = Math.min(820, G.aimDist + 340 * dt); G.rangeOverrideUntil = now + 1200; }
  if (keys.has("ArrowDown")) { G.aimDist = Math.max(170, G.aimDist - 340 * dt); G.rangeOverrideUntil = now + 1200; }
  const wantFireEarly = mouse.down || keys.has("Space") || touchFire || padFire;
  if (arrowTurn || keys.has("KeyQ") || keys.has("KeyE")) {
    manualAim = true;
    const turn = arrowTurn || (keys.has("KeyE") ? 1 : -1);
    p.turret += turn * tank.turretSpeed * dt;
    const assist = findAssist(p.turret, 0.27, now);
    if (assist) {
      const toward = Math.sign(assist.diff) === turn;
      p.turret += assist.diff * Math.min(1, dt * (toward ? 11 : 3));
      settleRange(assist.dist);
    }
  } else if (padAimX !== 0 || padAimY !== 0) {
    manualAim = true;
    if (padAimY !== 0) {
      G.aimDist = clamp(G.aimDist - padAimY * 340 * dt, 170, 820);
      G.rangeOverrideUntil = now + 1200;
    }
    if (padAimX !== 0) {
      p.turret += padAimX * tank.turretSpeed * 1.55 * dt;
      const assist = findAssist(p.turret, 0.27, now);
      if (assist) {
        const toward = Math.sign(assist.diff) === Math.sign(padAimX);
        p.turret += assist.diff * Math.min(1, dt * (toward ? 11 : 3));
        settleRange(assist.dist);
      }
    }
  } else if (mouse.seen && !joy.active && !manualAim) {
    aimAngle = Math.atan2(mouse.y - p.y, mouse.x - p.x);
  } else if (touchAim.active) {
    aimAngle = Math.atan2(touchAim.y - p.y, touchAim.x - p.x);
  } else {
    const assist = findAssist(p.turret, wantFireEarly ? 0.52 : 0.42, now);
    if (assist && (wantFireEarly || assist.id === G.lockId)) {
      p.turret += assist.diff * Math.min(1, dt * (wantFireEarly ? 7 : 5));
      settleRange(assist.dist);
    }
  }
  if (aimAngle !== null) {
    const assist = findAssist(aimAngle, 0.31, now);
    if (assist) {
      aimAngle = Math.atan2(assist.y - p.y, assist.x - p.x);
      settleRange(assist.dist);
    }
    const diff = angleDiff(p.turret, aimAngle);
    const step = tank.turretSpeed * dt;
    p.turret += clamp(diff, -step, step);
  }
  const lock = findAssist(p.turret, 0.24, now);
  G.lockTarget = lock;
  G.lockId = lock ? lock.id : null;
  /* firing */
  p.reload = Math.max(0, p.reload - dt);
  const wantFire = mouse.down || keys.has("Space") || touchFire || padFire;
  if (wantFire && p.reload <= 0 && G.ammo[G.ammoType] <= 0) {
    const fallback = ["ap","he","smoke"].find((a) => G.ammo[a] > 0);
    if (fallback) {
      say("Out of " + G.ammoType.toUpperCase() + " shells — switched to " + fallback.toUpperCase() + ". Resupply from drops/kits.");
      G.ammoType = fallback;
    } else {
      say("Out of ammunition! Find a supply drop or repair kit to resupply.");
      p.reload = 0.6;
    }
  }
  if (wantFire && p.reload <= 0 && G.ammoType === "special" && now < p.specialCdUntil) {
    if (now > (p._specialMsgAt || 0)) {
      p._specialMsgAt = now + 1600;
      say("🟣 AP-X recharging — " + ((p.specialCdUntil - now) / 1000).toFixed(1) + "s between special shots.");
    }
    p.reload = 0.35;
  }
  if (wantFire && p.reload <= 0 && G.ammo[G.ammoType] > 0 &&
      !(G.ammoType === "special" && now < p.specialCdUntil)) {
    const firedAmmo = G.ammoType;
    const firedTrack = p.trackArmed && firedAmmo !== "smoke";
    G.ammo[G.ammoType]--;
    p.reload = RELOAD_SECONDS;
    p.protectUntil = 0;
    p.lastFiredAt = now; p.hidden = false;
    if (firedTrack) { p.trackArmed = false; p.trackCdUntil = now + TAC.trackCd; }
    if (firedAmmo === "special") p.specialCdUntil = now + TAC.specialCd;
    const tipX = p.x + Math.cos(p.turret) * (tank.barrel + 16);
    const tipY = p.y + Math.sin(p.turret) * (tank.barrel + 16);
    const dmgMult = firedAmmo === "ap" ? 1.12 : firedAmmo === "he" ? 0.85 :
      firedAmmo === "special" ? 1.5 : 0;
    const shellSpeed = tank.shellSpeed * (firedAmmo === "special" ? 1.18 : 1);
    G.shells.push({
      x: tipX, y: tipY, vx: Math.cos(p.turret) * shellSpeed, vy: Math.sin(p.turret) * shellSpeed,
      team: G.team, damage: tank.damage * dmgMult * weaponMult(), owner: "player", ownerId: "player",
      life: 1.8, ammo: firedAmmo, track: firedTrack, fromX: p.x, fromY: p.y, z: eyeZ(p.x, p.y),
    });
    p.shake = Math.min(8, p.shake + (REDUCED_MOTION ? 0.8 : 3));
    p.recoilAt = now;
    muzzleFlash(tipX, tipY, p.turret, firedAmmo === "special" ? 1.5 : 1);
    sfx.shoot(p.x, p.y, firedAmmo === "special" ? 230 : tank.damage, true);
    rumbleFire();
  }
  /* repair channel: R key / hold X */
  const repairing = keys.has("KeyR") || padRepairHeld;
  if (repairing && !p.trackBroken && (G.mode === "convoy" || G.mode === "base")) {
    const tr = G.trucks.find((x) => x.hp > 0 && x.hp < x.maxHp && dist2(x.x, x.y, p.x, p.y) < 130);
    const st = G.structures.find((x) => x.team === G.team && x.hp > 0 && x.hp < x.maxHp &&
      dist2(x.x + x.w / 2, x.y + x.h / 2, p.x, p.y) < 170);
    if (tr) { tr.hp = Math.min(tr.maxHp, tr.hp + 90 * dt); G.repairChannel += dt; }
    else if (st) { st.hp = Math.min(st.maxHp, st.hp + 110 * dt); G.repairChannel += dt; }
    if ((tr || st) && G.repairChannel > 0.55) {
      G.repairChannel = 0;
      sfx.repairTick();
      floatText(p.x, p.y - 34, "🔧 repairing…", "#b7dd8f");
    }
  }
  updateHidden(p, Math.abs(p.speed), now);
}
/* ---------- AI ---------- */
const extractFor = (t) => CURMAP.extract[t] || CURMAP.extract.blue;
function hostileTo(bot, otherTeam, otherId) {
  if (G.mode === "lts") return otherId !== bot.id;
  return otherTeam !== bot.team;
}
function updateBots(dt, now) {
  const p = G.player;
  const detectBase = G.weather === "sandstorm" ? 520 : G.weather === "fog" ? 620 : G.weather === "rain" ? 900 : G.weather === "dust" ? 820 : 1150;
  for (const bot of G.bots) {
    const detectRange = detectBase + Math.max(0, elevationAt(bot.x, bot.y)) * 9; /* high ground sees farther */
    if (bot.hp <= 0) {
      const noRespawn = G.mode === "lts" || bot.boss ||
        (G.mode === "survival" && bot.team === G.enemy) ||
        (G.mode === "boss" && bot.team === G.enemy);
      if (noRespawn) { bot.eliminated = true; continue; }
      bot.respawnIn -= dt;
      if (bot.respawnIn <= 0) {
        const spRaw = G.mode === "convoy" && bot.team === G.enemy
          ? { x: 1500 + Math.random() * 500, y: 500 + Math.random() * 500 }
          : bestSpawn(bot.team, [p, ...G.bots.filter((b) => b.team !== bot.team)]);
        const sp = clearSpawn(spRaw.x, spRaw.y, 34);
        bot.x = sp.x; bot.y = sp.y; bot.hp = bot.maxHp; bot.reload = 2;
        bot.protectUntil = now + 2500;
        bot.hull = spawnHull(bot.team);
        bot.turret = bot.hull;
        bot.healOver = null;
        if (bot.ammo) bot.ammo.special = 3;
        tacReset(bot);
        driveReset(bot, sp.x, sp.y, bot.hull);
      }
      continue;
    }
    /* target selection */
    let target = null; // {x,y,kind,ref}
    let targetD = Infinity;
    const consider = (x, y, kind, ref, hidden) => {
      const d = dist2(bot.x, bot.y, x, y);
      const range = detectRange * (bot.personality === "sniper" ? 1.25 : 1) * (hidden ? 0.4 : 1);
      if (d < targetD && d < range && !inSmoke(x, y)) {
        targetD = d; target = { x, y, kind, ref };
      }
    };
    if (!p.dead && hostileTo(bot, G.team, "player")) consider(p.x, p.y, "player", null, p.hidden);
    for (const other of G.bots) {
      if (other === bot || other.hp <= 0) continue;
      if (hostileTo(bot, other.team, other.id)) consider(other.x, other.y, "bot", other, other.hidden);
    }
    if (G.mode === "convoy" && bot.team === G.enemy) {
      for (const tr of G.trucks) if (tr.hp > 0 && !tr.done) consider(tr.x, tr.y, "truck", tr);
    }
    if (G.mode === "base" && !bot.boss) {
      const foeCmd = G.structures.find((x) => x.kind === "command" && x.team !== bot.team && x.hp > 0);
      const foeStruct = G.structures.filter((x) => x.team !== bot.team && x.hp > 0 && x.kind !== "fence")
        .sort((a, b) => dist2(bot.x, bot.y, a.x, a.y) - dist2(bot.x, bot.y, b.x, b.y))[0];
      const pick = bot.personality === "aggressive" || bot.personality === "tactical" ? foeCmd : foeStruct;
      if (pick && (!target || targetD > 520)) {
        target = { x: pick.x + pick.w / 2, y: pick.y + pick.h / 2, kind: "structure", ref: pick };
        targetD = dist2(bot.x, bot.y, target.x, target.y);
      }
    }
    /* goal selection */
    let goal = null;
    const ally = bot.team === G.team && G.mode !== "lts";
    if (bot.boss) {
      goal = { x: p.x, y: p.y };
    } else if (G.mode === "heist") {
      if (bot.carrying) goal = extractFor(bot.team);
      else if (bot.personality === "defensive" || bot.personality === "sniper") {
        const own = G.crates.find((c) => c.home === bot.team && c.state === "home");
        goal = own ? { x: own.x, y: own.y } : extractFor(bot.team);
      } else {
        const loot = G.crates.filter((c) => c.state !== "carried" && c.home !== bot.team)
          .sort((a, b) => dist2(bot.x, bot.y, a.x, a.y) - dist2(bot.x, bot.y, b.x, b.y))[0];
        goal = loot ? { x: loot.x, y: loot.y } : extractFor(bot.team === "blue" ? "red" : "blue");
      }
      if (ally && G.squadCmd === "follow" && !bot.carrying) goal = { x: p.x + 90, y: p.y + 60 };
    } else if (G.mode === "convoy") {
      if (bot.team === G.enemy) {
        const lead = G.trucks.find((tr) => tr.hp > 0 && !tr.done) || G.trucks[0];
        goal = lead ? { x: lead.x, y: lead.y } : { x: 1200, y: 560 };
      } else {
        const lead = G.trucks.find((tr) => tr.hp > 0 && !tr.done) || G.trucks[0];
        goal = G.squadCmd === "follow" ? { x: p.x + 90, y: p.y + 60 }
          : lead ? { x: lead.x + 110, y: lead.y - 60 } : { x: p.x, y: p.y };
      }
    } else if (G.mode === "base") {
      const foeCmd = G.structures.find((x) => x.kind === "command" && x.team !== bot.team && x.hp > 0);
      const own = G.structures.find((x) => x.kind === "command" && x.team === bot.team);
      if (ally && G.squadCmd === "follow") goal = { x: p.x + 90, y: p.y + 60 };
      else if (ally && G.squadCmd === "defend" && own) goal = { x: own.x + own.w / 2 + 160, y: own.y };
      else if (bot.personality === "defensive" && own) goal = { x: own.x + own.w / 2 + (bot.team === "blue" ? 220 : -220), y: own.y + (bot.seed > 5 ? 120 : -120) };
      else if (foeCmd) goal = { x: foeCmd.x + foeCmd.w / 2 + (bot.team === "blue" ? -330 : 330), y: foeCmd.y + (bot.seed > 5 ? 90 : -90) };
    } else if (G.mode === "survival" || G.mode === "boss") {
      if (ally) goal = G.squadCmd === "follow" ? { x: p.x + 90, y: p.y + 60 }
        : G.squadCmd === "defend" ? { x: p.x + 160, y: p.y - 80 } : { x: p.x + 220, y: p.y + 40 };
      else goal = { x: p.x, y: p.y };
    } else if (G.mode === "lts") {
      const dc = dist2(bot.x, bot.y, G.shrink.cx, G.shrink.cy);
      const ringA = Math.atan2(bot.y - G.shrink.cy, bot.x - G.shrink.cx);
      if (dc > G.shrink.r - 140) {
        const rr = Math.max(228, G.shrink.r * 0.55); /* ring around the crater, never in it */
        goal = { x: G.shrink.cx + Math.cos(ringA) * rr, y: G.shrink.cy + Math.sin(ringA) * rr };
      } else if (target) goal = { x: target.x, y: target.y };
      else {
        const rr = Math.max(228, G.shrink.r * 0.4);
        goal = { x: G.shrink.cx + Math.cos(bot.seed * 7) * rr, y: G.shrink.cy + Math.sin(bot.seed * 7) * rr };
      }
    } else {
      /* classic / domination */
      if (ally && G.squadCmd === "follow") goal = { x: p.x + (bot.seed > 5 ? 110 : -110), y: p.y + 70 };
      else if (ally && G.squadCmd === "defend") {
        const held = ZONES.filter((z, i) => G.zoneState[i].owner === bot.team);
        const z = held[0] || ZONES[1];
        goal = { x: z.x + (bot.seed > 5 ? 70 : -70), y: z.y + 50 };
      } else if (G.mode === "domination") {
        const open = ZONES.filter((z, i) => G.zoneState[i].owner !== bot.team);
        const z = (open.length ? open : ZONES)
          .slice().sort((a, b) => dist2(bot.x, bot.y, a.x, a.y) - dist2(bot.x, bot.y, b.x, b.y))[0];
        goal = { x: z.x + Math.cos(bot.seed * 9) * 40, y: z.y + Math.sin(bot.seed * 9) * 40 };
      } else {
        const foeBase = spawnPoint(bot.team === "blue" ? "red" : "blue", 1);
        goal = bot.personality === "defensive"
          ? { x: (bot.x + foeBase.x) / 2, y: (bot.y + foeBase.y) / 2 }
          : { x: foeBase.x + Math.cos(bot.seed * 8) * 260, y: foeBase.y + Math.sin(bot.seed * 8) * 200 };
      }
    }
    /* retreat to repair kit when badly hurt */
    if (!bot.boss && !bot.carrying && bot.hp < bot.maxHp * 0.38 && !(target && targetD < 260)) {
      let bestKit = null, bestD = 1100;
      for (const k of G.kits) {
        const d = dist2(bot.x, bot.y, k.x, k.y);
        if (d < bestD) { bestD = d; bestKit = k; }
      }
      if (bestKit) goal = { x: bestKit.x, y: bestKit.y };
      else if (G.mode === "domination" && G.zoneState[0].owner === bot.team) goal = { x: ZONES[0].x, y: ZONES[0].y };
    }
    /* defensive / sniper AI falls back to a hiding spot and waits there */
    if (!bot.boss && !bot.carrying &&
        (bot.personality === "defensive" || bot.personality === "sniper") &&
        G.mode !== "heist" && G.mode !== "convoy" &&
        (!target || targetD > 640 || bot.hp < bot.maxHp * 0.55) &&
        !(ally && G.squadCmd === "follow")) {
      const spot = nearestCoverSpot(bot.x, bot.y, 820);
      if (spot) goal = spot;
    }
    if (!goal) goal = { x: 1200, y: 560 };
    /* combat positioning: routes, preferred range, hull-down holds */
    let moveGoal = aiCombatGoal(bot, target, targetD, goal, dt, G.bots);
    /* steering with obstacle + mine avoidance */
    let want = Math.atan2(moveGoal.y - bot.y, moveGoal.x - bot.x);
    const aheadX = bot.x + Math.cos(want) * 78, aheadY = bot.y + Math.sin(want) * 78;
    const probeBlocked = (ang, dist) => {
      const px = bot.x + Math.cos(ang) * dist, py = bot.y + Math.sin(ang) * dist;
      return pointBlocked(px, py, 20) || craterProbeBlocked(bot, px, py);
    };
    let blocked = probeBlocked(want, 84) || probeBlocked(want, 48);
    for (const m of G.mines) {
      if (m.team !== bot.team && now >= (m.armAt || 0) &&
          dist2(bot.x, bot.y, m.x, m.y) < 205) {
        /* spotted armed mine = instant death: swing wide around it */
        want = Math.atan2(bot.y - m.y, bot.x - m.x) + bot.strafe * 0.85;
        blocked = false;
      }
    }
    if (craterProbeBlocked(bot, bot.x + Math.cos(want) * 84, bot.y + Math.sin(want) * 84) ||
        craterProbeBlocked(bot, bot.x + Math.cos(want) * 48, bot.y + Math.sin(want) * 48)) blocked = true;
    if (blocked) {
      /* steer around whichever side is actually clear (smallest detour
         that is free); flip preference if stuck against a corner */
      let bestOff = null, bestScore = 1e9;
      for (const off of [0.5, -0.5, 0.95, -0.95, 1.45, -1.45]) {
        if (probeBlocked(want + off, 86)) continue;
        const score = Math.abs(off) + (Math.sign(off) === bot.strafe ? 0 : 0.12);
        if (score < bestScore) { bestScore = score; bestOff = off; }
      }
      want += bestOff != null ? bestOff : bot.strafe * 1.15;
      bot.stuckT = (bot.stuckT || 0) + dt;
      if (bot.stuckT > 1.6) { bot.strafe *= -1; bot.stuckT = 0; }
    } else bot.stuckT = 0;
    if (bot.y < CURMAP.guardY && !bot.boss) want = Math.PI / 2;
    const speedMult = (bot.personality === "recon" ? 1.18 : 1) * (bot.carrying ? 0.82 : 1)
      * (G.weather === "rain" ? 0.94 : 1) * terrainFactor(bot.x, bot.y)
      * (bot.boss && bot.phase === 3 ? 1.3 : 1) * slopeFactor(bot.x, bot.y, bot.hull);
    const atGoal = dist2(bot.x, bot.y, moveGoal.x, moveGoal.y) < 46;
    const prevX = bot.x, prevY = bot.y;
    const botImmobilized = bot.trackBroken || bot.repairing;
    if (botImmobilized) {
      driveStep(bot, bot.def, dt, { boost: speedMult, throttle: 0, turn: 0, turnMode: "hull" });
    } else if (bot._escapeT > 0) {
      /* stuck escape: reverse out with a turn bias, then re-approach */
      bot._escapeT -= dt;
      driveStep(bot, bot.def, dt, { boost: speedMult, throttle: -0.85, turn: bot._escapeDir || 1, turnMode: "hull" });
    } else if (moveGoal.reverse && target) {
      /* back away gun-first instead of turning tail */
      const faceWant = Math.atan2(target.y - bot.y, target.x - bot.x);
      driveStep(bot, bot.def, dt, {
        boost: speedMult, speedScale: 0.92, throttle: atGoal ? 0 : -0.92,
        turn: clamp(angleDiff(bot.hull, faceWant) * 1.9, -1, 1), turnMode: "hull",
      });
    } else {
      const align = Math.cos(angleDiff(bot.hull, want));
      let throttle = atGoal ? 0 : clamp(0.2 + align * 0.95, 0, 1);
      if (blocked) throttle = Math.min(throttle, 0.42); /* ease off, don't grind the corner */
      driveStep(bot, bot.def, dt, {
        boost: speedMult, speedScale: 0.84, throttle,
        turn: clamp(angleDiff(bot.hull, want) * 1.9, -1, 1), turnMode: "hull",
      });
    }
    driveCollide(bot, dt, prevX, prevY, bot.boss ? 60 : TANK_COLLIDE_R);
    /* stuck detection: throttle applied but barely moving -> back out */
    if (!bot.trackBroken && !(bot._escapeT > 0) && Math.abs(bot.throttle || 0) > 0.35 && Math.abs(bot.speed) > 34 &&
        Math.hypot(bot.x - prevX, bot.y - prevY) < Math.abs(bot.speed) * dt * 0.22) {
      bot._stuckFor = (bot._stuckFor || 0) + dt;
      if (bot._stuckFor > 0.9) { bot._escapeT = 0.85; bot._escapeDir = bot.strafe || 1; bot._stuckFor = 0; }
    } else bot._stuckFor = 0;
    updateHidden(bot, Math.hypot(bot.vx, bot.vy), now);
    /* mine deployment */
    bot.mineCooldown -= dt;
    if (bot.mineCooldown <= 0 && target && targetD < 620 &&
        (bot.personality === "tactical" || bot.personality === "defensive" || bot.personality === "recon")) {
      bot.mineCooldown = 26 + Math.random() * 22;
      const mSpot = mineDeploySpot(bot);
      if (activeMinesOf(bot.id) < TAC.mineActive) deployMine(mSpot.x, mSpot.y, bot.team, bot.id);
      if (dist2(bot.x, bot.y, p.x, p.y) < 560) sfx.mineArm(bot.x, bot.y);
    }
    /* smoke grenade: cover a retreat when badly hurt */
    if (!bot.boss && target && targetD < 540 && bot.hp < bot.maxHp * 0.38 &&
        now >= bot.smokeCdUntil && Math.random() < dt * 0.6) {
      bot.smokeCdUntil = now + TAC.smokeCd;
      const mx = (bot.x + target.x) / 2, my = (bot.y + target.y) / 2;
      throwSmokeGrenade(bot, Math.atan2(my - bot.y, mx - bot.x),
        dist2(bot.x, bot.y, mx, my), bot.team, bot.id);
    }
    /* turret + firing */
    bot.reload = Math.max(0, bot.reload - dt);
    if (target) {
      const aimErr = Math.sin(now / 620 + bot.seed * 7) * 0.075 * G.DIFF.err
        * (bot.personality === "sniper" ? 0.45 : 1);
      const leadT = targetD / bot.def.shellSpeed * 0.75;
      let tx = target.x, ty = target.y;
      if (target.kind === "player") { tx += Math.cos(p.hull) * p.speed * leadT; ty += Math.sin(p.hull) * p.speed * leadT; }
      else if (target.kind === "bot") { tx += target.ref.vx * leadT; ty += target.ref.vy * leadT; }
      const wantTurret = Math.atan2(ty - bot.y, tx - bot.x) + aimErr;
      const tStep = bot.def.turretSpeed * dt * (bot.boss && bot.phase >= 2 ? 1.25 : 1);
      bot.turret += clamp(angleDiff(bot.turret, wantTurret), -tStep, tStep);
      const range = (bot.boss ? 780 : bot.personality === "sniper" ? 720 : 560) + Math.max(0, elevationAt(bot.x, bot.y)) * 7;
      const aligned = Math.abs(angleDiff(bot.turret, Math.atan2(target.y - bot.y, target.x - bot.x))) < 0.09;
      if (bot.reload <= 0 && targetD < range && aligned &&
          lineOfSight(bot.x, bot.y, target.x, target.y, false) && !inSmoke(bot.x, bot.y)) {
        bot.reload = RELOAD_SECONDS;
        bot.protectUntil = 0;
        let botAmmo = "ap";
        const targetHp = target.kind === "player" ? p.hp : target.kind === "bot" ? target.ref.hp : 0;
        if (target.kind === "structure") botAmmo = "he";
        else if (!bot.boss && targetHp > 420 && bot.ammo && bot.ammo.special > 0 &&
            now >= bot.specialCdUntil && Math.random() < 0.16) botAmmo = "special";
        else if (bot.hp < bot.maxHp * 0.3 && Math.random() < 0.3) botAmmo = "smoke";
        else if (Math.random() < 0.22) botAmmo = "he";
        const botTrack = !bot.boss && botAmmo !== "smoke" && targetD < 540 &&
          now >= bot.trackCdUntil && Math.random() < 0.14;
        if (botTrack) bot.trackCdUntil = now + TAC.trackCd;
        if (botAmmo === "special") { bot.ammo.special--; bot.specialCdUntil = now + TAC.specialCd; }
        const depotDown = G.mode === "base" && G.structures.some(
          (st) => st.kind === "depot" && st.team === bot.team && st.hp <= 0);
        const dmg = bot.def.damage * G.DIFF.dmg * (bot.elite && !bot.boss ? 1.25 : 1)
          * (bot.boss && bot.phase === 3 ? 1.25 : 1) * (depotDown ? 0.85 : 1)
          * (botAmmo === "ap" ? 1.12 : botAmmo === "he" ? 0.85 : botAmmo === "special" ? 1.5 : 0);
        const burst = bot.boss && bot.phase >= 2 ? 3 : 1;
        for (let i = 0; i < burst; i++) {
          const a = bot.turret + (i - (burst - 1) / 2) * 0.045;
          const bSpeed = bot.def.shellSpeed * (botAmmo === "special" ? 1.18 : 1);
          G.shells.push({
            x: bot.x + Math.cos(a) * (bot.def.barrel * (bot.boss ? 1.4 : 1) + 16),
            y: bot.y + Math.sin(a) * (bot.def.barrel * (bot.boss ? 1.4 : 1) + 16),
            vx: Math.cos(a) * bSpeed, vy: Math.sin(a) * bSpeed,
            team: bot.team, damage: dmg, owner: "bot", ownerId: bot.id, life: 1.8,
            ammo: botAmmo, track: botTrack && i === 0, fromX: bot.x, fromY: bot.y, z: eyeZ(bot.x, bot.y),
          });
        }
        bot.recoilAt = now;
        bot.lastFiredAt = now; bot.hidden = false;
        muzzleFlash(bot.x + Math.cos(bot.turret) * (bot.def.barrel * (bot.boss ? 1.4 : 1) + 16),
                bot.y + Math.sin(bot.turret) * (bot.def.barrel * (bot.boss ? 1.4 : 1) + 16),
                bot.turret, bot.boss ? 2.1 : 1);
        sfx.shoot(bot.x, bot.y, botAmmo === "special" ? 230 : bot.def.damage, false);
      }
    } else {
      bot.turret = angleLerp(bot.turret, bot.hull, dt * 1.6);
    }
    /* repair station pickup: generous radius, heal over ~2.2s */
    tickHealOver(bot, dt, now, false);
    for (let i = G.kits.length - 1; i >= 0; i--) {
      const k = G.kits[i];
      if (dist2(bot.x, bot.y, k.x, k.y) < KIT_PICKUP_R && bot.hp < bot.maxHp) {
        startHealOver(bot);
        G.kits.splice(i, 1);
        scheduleKitRespawn(now);
        floatText(bot.x, bot.y - 30, "✚ REPAIRING", "#8fe063");
        if (dist2(bot.x, bot.y, p.x, p.y) < 700) sfx.heal();
      }
    }
    /* heist crate pickup / extract */
    if (G.mode === "heist" && !bot.carrying) {
      const c = G.crates.find((cr) => cr.state !== "carried" && cr.home !== bot.team &&
        dist2(bot.x, bot.y, cr.x, cr.y) < 48);
      if (c) {
        c.state = "carried"; c.carrier = bot.id; bot.carrying = true;
        say("💰 " + bot.name + " grabbed a gold crate!");
      }
    }
    if (G.mode === "heist" && bot.carrying) {
      const ex = extractFor(bot.team);
      if (dist2(bot.x, bot.y, ex.x, ex.y) < 95) {
        const c = G.crates.find((cr) => cr.state === "carried" && cr.carrier === bot.id);
        if (c) { c.state = "home"; c.carrier = ""; c.x = ex.x + 300; c.y = ex.y; }
        bot.carrying = false;
        G.heistScore[bot.team]++;
        say("💰 " + bot.team.toUpperCase() + " extracted a crate (" + G.heistScore[bot.team] + "/3)!");
        if (G.heistScore[bot.team] >= 3) {
          endMatch(bot.team === G.team, bot.team === G.team ? "Victory!" : "Defeat",
            bot.team.toUpperCase() + " extracted 3 gold crates first.");
        }
      }
    }
  }
  /* bunkers shoot in base mode */
  if (G.mode === "base") {
    for (const st of G.structures) {
      if (st.kind !== "bunker" || st.hp <= 0) continue;
      st.reload = Math.max(0, st.reload - dt);
      const cx = st.x + st.w / 2, cy = st.y + st.h / 2;
      let tx = null, ty = null, td = 620;
      if (!p.dead && st.team !== G.team) {
        const d = dist2(cx, cy, p.x, p.y);
        if (d < td) { td = d; tx = p.x; ty = p.y; }
      }
      for (const bot of G.bots) {
        if (bot.hp <= 0 || bot.team === st.team) continue;
        const d = dist2(cx, cy, bot.x, bot.y);
        if (d < td) { td = d; tx = bot.x; ty = bot.y; }
      }
      if (tx !== null && st.reload <= 0 && lineOfSight(cx, cy, tx, ty, false)) {
        st.reload = RELOAD_SECONDS;
        const a = Math.atan2(ty - cy, tx - cx);
        G.shells.push({
          x: cx + Math.cos(a) * 44, y: cy + Math.sin(a) * 44,
          vx: Math.cos(a) * 740, vy: Math.sin(a) * 740,
          team: st.team, damage: 78 * G.DIFF.dmg, owner: "bot", ownerId: st.id, life: 1.6,
          ammo: "ap", fromX: cx, fromY: cy, z: 34,
        });
      }
    }
  }
}

/* ---------- shells ---------- */
function shellImpact(sh, x, y, kind) {
  if (sh.ammo === "smoke") {
    explode(x, y, false, { kind: "dirt" });
    sfx.smokeHiss(x, y);
  } else if (sh.ammo === "he") {
    explode(x, y, true);
  } else if (sh.ammo === "special") {
    explode(x, y, true, { kind: "special" });
  } else {
    explode(x, y, false, { kind: kind || "dirt" });
  }
  if (sh.ammo === "smoke") {
    G.smokes.push({ x, y, until: performance.now() + 12000, r: 120, kind: "shell" });
    if (sh.owner === "player") say("💨 Smoke deployed — enemy vision blocked there.");
  } else if (sh.ammo === "he") {
    areaDamage(x, y, 95, sh.damage * 0.55, sh.owner === "player", sh.team,
      { attackerId: sh.ownerId || (sh.owner === "player" ? "player" : null) });
  }
}
function updateShells(dt) {
  const p = G.player;
  for (let si = G.shells.length - 1; si >= 0; si--) {
    const sh = G.shells[si];
    if (!sh.whizzed && sh.owner !== "player" && !p.dead) {
      const dP = dist2(sh.x, sh.y, p.x, p.y);
      if (dP < 120 && dP > 34) {
        sh.whizzed = true;
        const f = { x: Math.cos(G.chaseAngle), y: Math.sin(G.chaseAngle) };
        sfx.whizz(clamp(((sh.x - p.x) * -f.y + (sh.y - p.y) * f.x) / 90, -1, 1));
      }
    }
    if (qualityLevel() > 0 && Math.random() < 0.55) {
      spawnP({ x: sh.x, y: sh.y, vx: 0, vy: 0, z: 26, vz: 2, life: 0,
        maxLife: 0.34, size: 2.6, kind: "trail", color: "rgba(230,224,208,0.4)" });
    }
    let dead = false;
    const steps = 3;
    for (let step = 0; step < steps && !dead; step++) {
      sh.x += (sh.vx * dt) / steps;
      sh.y += (sh.vy * dt) / steps;
      /* structures */
      const stHit = G.structures.find((st) => st.hp > 0 &&
        sh.x >= st.x && sh.x <= st.x + st.w && sh.y >= st.y && sh.y <= st.y + st.h);
      if (stHit) {
        if (sh.ammo !== "smoke") {
          const mult = sh.ammo === "he" ? 1.9 : sh.ammo === "special" ? 1.1 : sh.ammo === "ap" ? 0.6 : 0;
          damageStructure(stHit, sh.damage * mult, sh.owner === "player", sh.team);
          if (sh.owner === "player") { G.hitMarkerUntil = performance.now() + 300; G.hitMarkerKill = false; }
        }
        shellImpact(sh, sh.x, sh.y, "concrete"); dead = true; break;
      }
      /* obstacles */
      let hitObstacle = false;
      for (let oi = 0; oi < OBSTACLES.length; oi++) {
        if (G.destroyedObstacles.has(oi)) continue;
        const o = OBSTACLES[oi];
        if (!SOLID_KINDS.has(o.kind)) continue;
        if ((OBSTACLE_HEIGHT[o.kind] || 30) + elevationAt(o.x + o.w / 2, o.y + o.h / 2) <= (sh.z || 27)) continue;
        if ((OBSTACLE_HEIGHT[o.kind] || 30) + elevationAt(o.x + o.w / 2, o.y + o.h / 2) <= (sh.z || 27)) continue; /* flies over low cover */
        if (sh.x >= o.x && sh.x <= o.x + o.w && sh.y >= o.y && sh.y <= o.y + o.h) {
          if (sh.ammo !== "smoke") {
            const mult = sh.ammo === "he" ? 1.9 : sh.ammo === "special" ? 1.1 : sh.ammo === "ap" ? 0.6 : 0;
            damageObstacle(oi, sh.damage * mult * (o.kind === "hedge" || o.kind === "haystack" ? 0.9 : 1), sh.owner === "player", { team: sh.team });
          }
          shellImpact(sh, sh.x, sh.y, o.kind === "hedge" || o.kind === "haystack" ? "wood" : "concrete"); dead = true; hitObstacle = true; break;
        }
      }
      if (hitObstacle) break;
      /* trees */
      for (let ti = 0; ti < TREES.length; ti++) {
        if (G.destroyedTrees.has(ti)) continue;
        const t = TREES[ti];
        if (dist2(sh.x, sh.y, t.x, t.y) < t.r * 0.8) {
          if (sh.ammo !== "smoke") damageTree(ti, sh.damage * (sh.ammo === "he" ? 1.6 : sh.ammo === "special" ? 0.9 : 0.8), sh.owner === "player");
          shellImpact(sh, sh.x, sh.y, "wood"); dead = true; break;
        }
      }
      if (dead) break;
      /* barrels */
      const barrel = G.barrels.find((b) => !b.dead && dist2(b.x, b.y, sh.x, sh.y) < 20);
      if (barrel) {
        explodeBarrel(barrel, sh.owner === "player", sh.team);
        dead = true; break;
      }
      /* enemy mines are shootable */
      const mineIdx = G.mines.findIndex((m) => m.team !== sh.team && dist2(m.x, m.y, sh.x, sh.y) < 17);
      if (mineIdx >= 0) {
        const m = G.mines[mineIdx];
        G.mines.splice(mineIdx, 1);
        explode(m.x, m.y, false);
        if (sh.owner === "player") say("💥 Enemy mine cleared!");
        dead = true; break;
      }
      /* convoy trucks (enemy fire only) */
      if (G.mode === "convoy" && sh.team === G.enemy) {
        const tr = G.trucks.find((x) => x.hp > 0 && !x.done && dist2(x.x, x.y, sh.x, sh.y) < 34);
        if (tr) {
          if (sh.ammo !== "smoke") tr.hp -= sh.damage * (sh.ammo === "he" ? 1.3 : sh.ammo === "special" ? 1.3 : 0.9);
          shellImpact(sh, sh.x, sh.y); dead = true; break;
        }
      }
      /* bots */
      for (const bot of G.bots) {
        if (bot.hp <= 0) continue;
        if (sh.ownerId === bot.id) continue;
        if (bot.team === sh.team && G.mode !== "lts") continue;
        const radius = bot.boss ? 78 : 30;
        if (dist2(bot.x, bot.y, sh.x, sh.y) < radius) {
          if (performance.now() < bot.protectUntil) { shellImpact(sh, sh.x, sh.y); dead = true; break; }
          if (sh.ammo !== "smoke") {
            const dir = dirMult(bot.hull, bot.x, bot.y, sh.fromX, sh.fromY);
            const hd = hullDownFactor(bot.x, bot.y, sh.fromX, sh.fromY);
            const tz = trackZone(bot, sh.x, sh.y);
            const attackerId = sh.ownerId || (sh.owner === "player" ? "player" : null);
            let dmg, killed;
            if (sh.ammo === "special") {
              dmg = Math.floor(bot.hp / 2);
              sfx.penetration(bot.x, bot.y);
              applyKnockback(bot, sh.fromX, sh.fromY, 240, attackerId);
              killed = damageBot(bot, dmg, sh.owner === "player", sh.team,
                { special: true, attackerId, track: sh.track });
            } else {
              dmg = effDamage(sh.damage * (sh.track ? 0.55 : 1) * dir.mult * hd, bot.def.armor);
              if (sh.ammo === "ap") dmg *= 1.08;
              const weak = bot.boss && dir.zone === "rear";
              if (weak) dmg *= 2.2;
              if (dir.zone === "front" && sh.ammo === "ap") sfx.ricochet(bot.x, bot.y);
              else sfx.penetration(bot.x, bot.y);
              applyKnockback(bot, sh.fromX, sh.fromY, sh.track ? 90 : sh.ammo === "ap" ? 70 : 40, attackerId);
              killed = damageBot(bot, dmg, sh.owner === "player", sh.team,
                { attackerId, track: sh.track });
              if (sh.owner === "player" && dir.zone === "rear") {
                G.rearCrits++;
                if (G.rearCrits >= 3) unlock("rear-gunner");
              }
            }
            if (!killed && bot.hp > 0 &&
                ((sh.track && (tz.zone || Math.random() < 0.35)) ||
                 (!sh.track && tz.zone && Math.random() < 0.12))) {
              breakTrack(bot, tz.side, sh.owner === "player");
            }
            if (sh.owner === "player") {
              G.hitMarkerUntil = performance.now() + 350; G.hitMarkerKill = killed;
              floatText(bot.x, bot.y - 34, sh.ammo === "special"
                  ? "🟣 -" + dmg + " AP-X (50% HP)"
                  : "-" + Math.round(dmg) + (dir.zone === "rear" ? " REAR CRIT!" : hd < 1 ? " hull-down" : ""),
                sh.ammo === "special" ? "#d9c2ff" : dir.zone === "rear" ? "#ff8a5c" : "#fff");
              if (dir.zone === "front" && sh.ammo !== "special") {
                floatText(bot.x, bot.y - 52, "front armour", "#c9c9c9");
              }
            }
          }
          shellImpact(sh, sh.x, sh.y); dead = true; break;
        }
      }
      if (dead) break;
      /* player */
      if (!p.dead && sh.owner !== "player" && (sh.team !== G.team || G.mode === "lts") &&
          dist2(p.x, p.y, sh.x, sh.y) < 30) {
        if (performance.now() < p.protectUntil) { shellImpact(sh, sh.x, sh.y); dead = true; break; }
        if (sh.ammo !== "smoke") {
          const dir = dirMult(p.hull, p.x, p.y, sh.fromX, sh.fromY);
          const tz = trackZone(p, sh.x, sh.y);
          if (sh.ammo === "special") {
            applyKnockback(p, sh.fromX, sh.fromY, 240, sh.ownerId);
            hurtPlayer(0, sh.team, false, sh.fromX, sh.fromY,
              { special: true, attackerId: sh.ownerId, track: sh.track });
          } else {
            let dmg = effDamage(sh.damage * (sh.track ? 0.55 : 1) * dir.mult *
              hullDownFactor(p.x, p.y, sh.fromX, sh.fromY), G.tank.armor);
            if (sh.ammo === "ap") dmg *= 1.08;
            applyKnockback(p, sh.fromX, sh.fromY, sh.track ? 90 : sh.ammo === "ap" ? 70 : 40, sh.ownerId);
            hurtPlayer(dmg, sh.team, dir.zone === "rear", sh.fromX, sh.fromY,
              { attackerId: sh.ownerId, track: sh.track });
          }
          if (!p.dead && p.hp > 0 &&
              ((sh.track && (tz.zone || Math.random() < 0.35)) ||
               (!sh.track && tz.zone && Math.random() < 0.12))) {
            breakTrack(p, tz.side, false);
          }
        }
        shellImpact(sh, sh.x, sh.y); dead = true; break;
      }
      if (sh.x < -40 || sh.y < -40 || sh.x > WORLD.w + 40 || sh.y > WORLD.h + 40) { dead = true; break; }
    }
    sh.life -= dt;
    if (dead || sh.life <= 0) {
      if (!dead && sh.life <= 0) shellImpact(sh, sh.x, sh.y);
      G.shells.splice(si, 1);
    }
  }
}
/* ---------- mode logic, weather, events ---------- */
function scoreLine() {
  if (MP.active) {
    if (MP.settings.teams) return "BLUE " + G.score.blue + "/" + MP.settings.killTarget +
      " · RED " + G.score.red + "/" + MP.settings.killTarget + " · room " + MP.code;
    const top = MP.viewEntities.slice().sort((a, b) => b.kills - a.kills)[0];
    return "Free-for-all · first to " + MP.settings.killTarget + " · you: " + G.matchKills +
      (top ? " · leader: " + top.name + " (" + top.kills + ")" : "") + " · room " + MP.code;
  }
  switch (G.mode) {
    case "classic": return "BLUE " + G.score.blue + "/" + WIN_SCORE + " · RED " + G.score.red + "/" + WIN_SCORE + " (vs AI)";
    case "domination": return "BLUE " + G.domScore.blue + "/60 · RED " + G.domScore.red + "/60 territory";
    case "heist": return G.team.toUpperCase() + " " + G.heistScore[G.team] + "/3 crates · " + G.enemy.toUpperCase() + " " + G.heistScore[G.enemy] + "/3";
    case "lts": {
      const alive = G.bots.filter((b) => b.hp > 0 && !b.eliminated).length + (G.player.dead ? 0 : 1);
      return alive + " tanks left · zone " + Math.round(G.shrink.r / 10) + " m";
    }
    case "survival": return "Wave " + Math.max(1, G.wave) + " · " + G.survivalKills + " knockouts · best wave " + (profile.bestWave || "—");
    case "boss": return "Your lives: " + G.bossLives + " · flank for the rear weak point";
    case "convoy": return "Trucks alive: " + G.trucks.filter((t) => t.hp > 0).length + "/3 · route: " +
      (CURMAP.id === "desert" ? (G.convoyRoute === 0 ? "village road" : "oasis road")
        : (G.convoyRoute === 0 ? "village" : "southern")) + " (V)";
    case "base": {
      const ec = G.structures.find((x) => x.kind === "command" && x.team === G.enemy);
      const oc = G.structures.find((x) => x.kind === "command" && x.team === G.team);
      return "Enemy command " + (ec ? Math.max(0, Math.round((ec.hp / ec.maxHp) * 100)) : 0) +
        "% · yours " + (oc ? Math.max(0, Math.round((oc.hp / oc.maxHp) * 100)) : 0) + "%";
    }
    default: return "";
  }
}
function objectiveLine() {
  if (MP.active) return MP.settings.teams
    ? "Teams — first team to " + MP.settings.killTarget + " kills wins"
    : "Free-for-all — first tank to " + MP.settings.killTarget + " kills wins";
  switch (G.mode) {
    case "classic": return "First team to " + WIN_SCORE + " kills wins";
    case "lts": return "Last tank standing — stay in the shrinking zone";
    case "domination": return "Hold A (armour) · B (ammo) · C (radar) — first to 60";
    case "heist": return G.playerCarrying ? "💰 Carrying gold — get to your extraction zone!" : "Steal a gold crate from enemy territory, extract it at your zone";
    case "survival": return G.waveQueue > 0 || G.bots.some((b) => b.team === G.enemy && b.hp > 0)
      ? "Wave " + Math.max(1, G.wave) + " — destroy every enemy tank" : "Wave cleared — supplies incoming, next wave soon";
    case "boss": return "Destroy Maus Prime — rear engine is the weak point";
    case "convoy": return "Escort the trucks to " + CURMAP.convoyDestName + " — repair with R / hold X, route with V";
    case "base": return "Destroy the enemy command centre — defend yours (repair with R / hold X)";
    default: return "";
  }
}
function updateMode(dt, now) {
  const p = G.player;
  if (G.endState) return;
  /* classic win */
  if (G.mode === "classic" && (G.score.red >= WIN_SCORE || G.score.blue >= WIN_SCORE)) {
    const w = G.score.red > G.score.blue ? "red" : "blue";
    endMatch(w === G.team, w === G.team ? "Victory!" : "Defeat",
      w.toUpperCase() + " team reached " + WIN_SCORE + " kills first (" +
      Math.max(G.score.red, G.score.blue) + "–" + Math.min(G.score.red, G.score.blue) + ").");
    return;
  }
  /* domination zones */
  if (G.mode === "domination") {
    ZONES.forEach((z, i) => {
      const st = G.zoneState[i];
      let blue = 0, red = 0;
      const count = (team, x, y) => { if (dist2(x, y, z.x, z.y) < z.r) { if (team === "blue") blue++; else red++; } };
      if (!p.dead) count(G.team, p.x, p.y);
      for (const b of G.bots) if (b.hp > 0) count(b.team, b.x, b.y);
      const holder = blue > red ? "blue" : red > blue ? "red" : null;
      if (holder && holder !== st.owner) {
        st.progress += dt * (holder === "blue" ? 1 : -1) * 0.34;
        if (holder === "blue" && st.progress >= 1) { st.owner = "blue"; st.progress = 1; say("🚩 Zone " + z.id + " (" + z.name + ") captured by BLUE"); }
        if (holder === "red" && st.progress <= -1) { st.owner = "red"; st.progress = -1; say("🚩 Zone " + z.id + " (" + z.name + ") captured by RED"); }
      } else if (st.owner) {
        st.progress = st.owner === "blue" ? 1 : -1;
      }
      if (st.owner) {
        st.tick += dt;
        if (st.tick >= 2) {
          st.tick = 0;
          G.domScore[st.owner]++;
          if (G.domScore[st.owner] >= 60) {
            endMatch(st.owner === G.team, st.owner === G.team ? "Victory!" : "Defeat",
              st.owner.toUpperCase() + " reached 60 territory points.");
          }
        }
      }
    });
    /* zone B ammo resupply for player standing in it */
    if (!p.dead && G.zoneState[1].owner === G.team && dist2(p.x, p.y, ZONES[1].x, ZONES[1].y) < ZONES[1].r) {
      if (Math.random() < dt * 0.5) { resupply(false); floatText(p.x, p.y - 36, "📦 resupplied (zone B)", "#b7dd8f"); }
    }
  }
  /* heist player */
  if (G.mode === "heist" && !p.dead) {
    if (!G.playerCarrying) {
      const c = G.crates.find((cr) => cr.state !== "carried" && cr.home !== G.team &&
        dist2(p.x, p.y, cr.x, cr.y) < 50);
      if (c) {
        c.state = "carried"; c.carrier = "player"; G.playerCarrying = true;
        say("💰 Gold crate picked up — you're slower now. Extract at your zone (marked on minimap)!");
        gainXp(15);
      }
    } else {
      const c = G.crates.find((cr) => cr.state === "carried" && cr.carrier === "player");
      if (c) { c.x = p.x; c.y = p.y; }
      const ex = extractFor(G.team);
      if (dist2(p.x, p.y, ex.x, ex.y) < 95) {
        if (c) { c.state = "home"; c.carrier = ""; c.x = ex.x + 300; c.y = ex.y; }
        G.playerCarrying = false;
        G.heistScore[G.team]++;
        gainXp(60);
        say("💰 Crate extracted! " + G.team.toUpperCase() + " " + G.heistScore[G.team] + "/3");
        if (G.heistScore[G.team] >= 3) endMatch(true, "Victory!", "Your team extracted 3 gold crates first.");
      }
    }
    for (const c of G.crates) {
      if (c.state === "carried" && c.carrier !== "player") {
        const carrier = G.bots.find((b) => b.id === c.carrier);
        if (carrier) { c.x = carrier.x; c.y = carrier.y; }
      }
    }
  }
  /* last tank standing shrink */
  if (G.mode === "lts") {
    const s = G.shrink;
    if (now > s.nextAt && s.targetR > 330) {
      s.targetR = Math.max(330, s.targetR * 0.68);
      s.nextAt = now + 38000;
      showBanner("⭕ The safe zone is shrinking — get inside the ring!");
    }
    s.r += (s.targetR - s.r) * Math.min(1, dt * 0.08);
    const hurtOutside = (x, y) => dist2(x, y, s.cx, s.cy) > s.r;
    if (!p.dead && hurtOutside(p.x, p.y)) {
      p.hp -= 14 * dt;
      if (Math.random() < dt * 2) { floatText(p.x, p.y - 34, "⚠ outside zone!", "#ff8a5c"); rumbleHit(26, false); }
      if (p.hp <= 0) hurtPlayer(9999, null, false);
    }
    for (const b of G.bots) {
      if (b.hp > 0 && hurtOutside(b.x, b.y)) damageBot(b, 16 * dt, false, null);
    }
    const aliveBots = G.bots.filter((b) => b.hp > 0 && !b.eliminated).length;
    if (!p.dead && aliveBots === 0) {
      gainXp(150);
      endMatch(true, "Last Tank Standing!", CURMAP.id === "desert"
        ? "You outlasted every rival in the desert."
        : "You outlasted every rival in Normandy.");
    }
  }
  /* survival waves */
  if (G.mode === "survival") {
    const enemiesAlive = G.bots.filter((b) => b.team === G.enemy && b.hp > 0).length;
    if (G.waveQueue > 0 && enemiesAlive < 4) {
      G.waveQueue--;
      const elite = G.wave >= 3 && Math.random() < 0.16 + G.wave * 0.02;
      const spots = CURMAP.survivalSpots;
      const sp = spots[Math.floor(Math.random() * spots.length)];
      G.bots.push(mkBot(G.enemy, G.wave + G.waveQueue, { x: sp[0], y: sp[1] }, { elite }));
    } else if (G.waveQueue === 0 && enemiesAlive === 0 && now > G.waveBreakUntil) {
      G.wave++;
      G.waveQueue = 2 + G.wave;
      if (G.wave >= 5) unlock("survivor");
      showBanner("🌊 Wave " + G.wave + " incoming — " + G.waveQueue + " enemy tanks!");
      if (G.wave > 1) {
        resupply(true);
        dropKit(p.x + 120, p.y + 60);
        say("📦 Between-wave supplies: ammo topped up, repair kit dropped nearby.");
        if (G.wave % 4 === 0) {
          G.weather = CURMAP.id === "desert"
            ? (G.wave % 8 === 0 ? "sandstorm" : "dust")
            : (G.wave % 8 === 0 ? "fog" : "rain");
          G.weatherUntil = now + 55000;
          say(CURMAP.id === "desert" ? "🏜 The desert turns against you…" : "🌦 The weather turns against you…");
        }
      }
      G.waveBreakUntil = now + 4000;
    }
  }
  /* convoy */
  if (G.mode === "convoy") {
    const route = CONVOY_ROUTES[G.convoyRoute];
    let arrived = 0;
    for (const tr of G.trucks) {
      if (tr.hp <= 0 || tr.done) { if (tr.done) arrived++; continue; }
      const wp = route[Math.min(tr.wp, route.length - 1)];
      const d = dist2(tr.x, tr.y, wp[0], wp[1]);
      if (d < 60) {
        tr.wp++;
        if (tr.wp >= route.length) {
          tr.done = true; arrived++;
          say("🚚 A supply truck reached " + CURMAP.convoyDestName + "!");
          gainXp(50);
          continue;
        }
      }
      const want = Math.atan2(wp[1] - tr.y, wp[0] - tr.x);
      tr.angle = angleLerp(tr.angle, want, dt * 1.6);
      tr.speed = (tr.speed || 0) + clamp(62 - (tr.speed || 0), -90 * dt, 55 * dt);
      tr.x += Math.cos(tr.angle) * tr.speed * dt;
      tr.y += Math.sin(tr.angle) * tr.speed * dt;
      collideCircle(tr, 22);
      if (tr.hp <= 0) { explode(tr.x, tr.y, true); say("🔥 A supply truck was destroyed!"); }
    }
    if (arrived >= 1 && G.trucks.every((t) => t.done || t.hp <= 0)) {
      endMatch(true, "Convoy delivered!", arrived + " of 3 trucks reached " + CURMAP.convoyDestName + ".");
    } else if (G.trucks.every((t) => t.hp <= 0)) {
      endMatch(false, "Convoy lost", "All three supply trucks were destroyed.");
    } else if (arrived >= 1 && now > G.ambushAt + 90000) {
      endMatch(true, "Convoy delivered!", "At least one truck made it through.");
    }
    if (now > G.ambushAt) {
      G.ambushAt = now + 45000 + Math.random() * 20000;
      const lead = G.trucks.find((t) => t.hp > 0 && !t.done);
      if (lead) {
        for (let i = 0; i < 2; i++) {
          G.bots.push(mkBot(G.enemy, i + 2, {
            x: clamp(lead.x + (i ? 520 : -520), 120, WORLD.w - 120),
            y: clamp(lead.y + (i ? 320 : -320), CURMAP.ambushMinY, WORLD.h - 120),
          }, { name: "Ambush " + (i + 1) }));
        }
        showBanner("⚠ Ambush! Enemy tanks are converging on the convoy!");
      }
    }
  }
  /* dynamic weather (per-map set; desert gets sandstorms) */
  if (now > G.weatherUntil) {
    G.weather = rollWeather(G.weather);
    G.weatherUntil = now + 60000 + Math.random() * 40000;
    showBanner(weatherBanner(G.weather));
  }
  /* battlefield events */
  if (now > G.eventAt) {
    G.eventAt = now + 50000 + Math.random() * 30000;
    const roll = Math.random();
    if (roll < 0.34) {
      for (let i = 0; i < 5; i++) {
        G.artillery.push({
          x: clamp(p.x + (Math.random() - 0.5) * 900, 80, WORLD.w - 80),
          y: clamp(p.y + (Math.random() - 0.5) * 700, CURMAP.artyMinY, WORLD.h - 80),
          at: now + 2600 + i * 650, r: 105,
        });
      }
      showBanner("💣 Artillery barrage incoming — red rings mark impact zones. Move!");
    } else if (roll < 0.62) {
      const x = 300 + Math.random() * (WORLD.w - 600), y = CURMAP.supplyMinY + Math.random() * (WORLD.h - CURMAP.supplyMinY - 140);
      G.supplyDrops.push({ x, y });
      showBanner("📦 Emergency supply drop on the battlefield — drive over it for full ammo, mines and repairs (marked on minimap).");
    } else if (roll < 0.82 && G.mode !== "lts" && G.mode !== "boss") {
      G.radarOutUntil = now + 25000;
      showBanner("📡 Radar jammed for 25s — minimap spotting is down!");
    } else if (CURMAP.id === "desert") {
      G.weather = "sandstorm"; G.weatherUntil = now + 24000;
      showBanner("🏜 A wall of sand rolls over the battlefield — SANDSTORM!");
    } else {
      G.weather = "fog"; G.weatherUntil = now + 22000;
      showBanner("🌫 A fog bank rolls off the Channel…");
    }
  }
  for (let i = G.artillery.length - 1; i >= 0; i--) {
    const a = G.artillery[i];
    if (!a.wh && a.at - now < 900 && a.at > now) { a.wh = true; sfx.artilleryWhistle(a.x, a.y); }
    if (now >= a.at) {
      G.artillery.splice(i, 1);
      explode(a.x, a.y, true);
      areaDamage(a.x, a.y, a.r, 150, false, G.enemy, { attackerId: null });
    }
  }
  /* landmines trigger (friendly-safe) */
  for (let i = G.mines.length - 1; i >= 0; i--) {
    const m = G.mines[i];
    if (now < (m.armAt || m.at + MINE_ARM_MS)) continue; /* still arming */
    let triggered = false, mineVictim = null;
    for (const bot of G.bots) {
      if (bot.hp <= 0 || bot.team === m.team) continue; /* friendly-safe */
      if (dist2(bot.x, bot.y, m.x, m.y) < 40) {
        const killed = damageBot(bot, bot.hp, m.ownerId === "player", m.team,
          { instant: true, attackerId: m.ownerId });
        if (killed && m.team === G.team) unlock("miner");
        triggered = true; mineVictim = bot; break;
      }
    }
    if (!triggered && !p.dead && m.team !== G.team && dist2(p.x, p.y, m.x, m.y) < 40) {
      hurtPlayer(p.hp, m.team, false, m.x, m.y, { instant: true, attackerId: m.ownerId });
      triggered = true; mineVictim = p;
    }
    if (triggered) {
      mineBlastKnockback(m, mineVictim); /* blast shoves nearby tanks (crater!) */
      G.mines.splice(i, 1);
      explode(m.x, m.y, true, { kind: "mine" });
      for (let j = 0; j < 16; j++) { /* dirt fountain */
        const a = Math.random() * Math.PI * 2, sp = 30 + Math.random() * 90;
        spawnP({ x: m.x, y: m.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, z: 4,
          vz: 150 + Math.random() * 190, life: 0, maxLife: 0.8 + Math.random() * 0.7,
          size: 4 + Math.random() * 6, kind: "debris",
          color: CURMAP.id === "desert" ? "#c9a05e" : "#6b5636" });
      }
    }
  }
  /* supply drops + repair kits (player) */
  for (let i = G.supplyDrops.length - 1; i >= 0; i--) {
    const d = G.supplyDrops[i];
    if (!p.dead && dist2(p.x, p.y, d.x, d.y) < 52) {
      G.supplyDrops.splice(i, 1);
      resupply(true);
      dropKit(p.x + 70, p.y + 40);
      say("📦 Supply drop collected — ammo and mines full, repair kit dropped beside you.");
      sfx.resupply();
    }
  }
  if (!p.dead) {
    tickHealOver(p, dt, now, true);
    for (let i = G.kits.length - 1; i >= 0; i--) {
      const k = G.kits[i];
      if (dist2(p.x, p.y, k.x, k.y) < KIT_PICKUP_R && p.hp < p.maxHp) {
        const total = startHealOver(p);
        G.kits.splice(i, 1);
        scheduleKitRespawn(now);
        resupply(false);
        say("✚ Repair station: restoring +" + Math.min(total, Math.round(p.maxHp - p.hp)) +
          " HP over ~2s · ammo + mines resupplied");
        floatText(p.x, p.y - 40, "✚ REPAIRING", "#8fe063");
        sfx.heal();
      }
    }
    processKitRespawns(now);
  }
  G.smokes = G.smokes.filter((sm) => sm.until > now);
}
