"use strict";
/* ===== FILE: assets/js/01-core-data-maps.js =====
   Load order for the split repo (classic scripts, one shared scope —
   keep this exact order, no modules):
     vendor/peerjs.min.js, 01-core-data-maps.js, 02-controller.js,
     03-settings-lobby.js, 04-game-engine.js, 05-rendering.js,
     06-minimap-hud.js, 07-multiplayer.js, 08-input-screens-boot.js
   ================================================================
   Normandy Tank Battle — Controller Edition (standalone)
   One self-contained file: no own server, no assets. Solo modes
   need no network; multiplayer rooms use peer-to-peer WebRTC
   (PeerJS library inlined below, public broker for signaling).
   Open directly in Chrome/Edge (or as a local file) so the
   Gamepad API + vibration are available at top level.
   ================================================================ */
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const REDUCED_MOTION = (() => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } })();

/* ---------- guarded storage (file:// / private mode safe) ---------- */
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* session-only */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
};

/* ---------- data (mirrors the original game) ---------- */
const RELOAD_SECONDS = 2;
const TANKS = [
  { id:"sherman", name:"M4 Sherman", nation:"USA", gun:"75 mm M3", blurb:"Reliable all-rounder. Decent speed, gun and armour for any job.",
    hp:600, speed:168, turn:2.1, turretSpeed:3.1, damage:84, shellSpeed:700, armor:5, hullL:56, hullW:34, turretR:15, barrel:34, color:"#5b6636", dark:"#414a26" },
  { id:"panzer4", name:"Panzer IV", nation:"Germany", gun:"75 mm KwK 40", blurb:"Accurate long gun and quick turret. Thin sides — keep moving.",
    hp:560, speed:158, turn:2.0, turretSpeed:3.4, damage:96, shellSpeed:780, armor:4, hullL:58, hullW:34, turretR:14, barrel:42, color:"#8a7a52", dark:"#665a3c" },
  { id:"t34", name:"T-34/85", nation:"USSR", gun:"85 mm ZiS-S-53", blurb:"Sloped armour, strong gun, forgiving to drive. A brawler.",
    hp:620, speed:178, turn:2.2, turretSpeed:2.9, damage:92, shellSpeed:740, armor:6, hullL:58, hullW:34, turretR:15, barrel:40, color:"#4c5e3a", dark:"#36452a" },
  { id:"tiger", name:"Tiger I", nation:"Germany", gun:"88 mm KwK 36", blurb:"Huge armour and a devastating 88. Slow, and everyone sees you.",
    hp:860, speed:112, turn:1.35, turretSpeed:2.1, damage:140, shellSpeed:840, armor:9, hullL:66, hullW:40, turretR:17, barrel:48, color:"#97865f", dark:"#6f6247" },
  { id:"cromwell", name:"Cromwell", nation:"Britain", gun:"75 mm QF", blurb:"Fastest tank on the field. Flank, sting, and be gone.",
    hp:460, speed:215, turn:2.7, turretSpeed:3.6, damage:70, shellSpeed:720, armor:3, hullL:54, hullW:32, turretR:13, barrel:32, color:"#55613c", dark:"#3d462b" },
  { id:"is2", name:"IS-2", nation:"USSR", gun:"122 mm D-25T", blurb:"A heavy hammer: massive shell and thick hide. Slow to turn.",
    hp:800, speed:122, turn:1.5, turretSpeed:2.2, damage:158, shellSpeed:800, armor:8, hullL:64, hullW:38, turretR:16, barrel:46, color:"#46543a", dark:"#313d29" },
];
const tankById = (id) => TANKS.find((t) => t.id === id) || TANKS[0];
const WORLD = { w: 2400, h: 1600 };
/* Central death crater on BOTH maps: rim radius 175, a tank whose centre
   crosses killR 142 falls in and is eliminated (respawn exactly 3.0s in
   respawn modes). Depth 58 world units below the surrounding terrain. */
const CRATER = { x: 1200, y: 800, r: 175, killR: 142, depth: 58 };
const craterDist = (x, y) => Math.hypot(x - CRATER.x, y - CRATER.y);
const inCraterKill = (x, y) => craterDist(x, y) < CRATER.killR;
function craterDelta(x, y) {
  const d = craterDist(x, y);
  if (d > CRATER.r + 80) return 0;
  const t = d / CRATER.r;
  let delta = 0;
  if (t < 1) {
    const u = clamp((1 - t) / 0.42, 0, 1);
    delta = -CRATER.depth * (u * u * (3 - 2 * u));
  }
  const lip = 7 * Math.exp(-Math.pow((d - CRATER.r) / 30, 2));
  return delta + lip;
}
/* steer a goal around the pit: if the straight line bot->goal crosses the
   crater, detour via a point outside the rim on the bot's side. */
function craterAvoidGoal(e, goal) {
  if (!goal) return goal;
  const gd = craterDist(goal.x, goal.y);
  let gx = goal.x, gy = goal.y;
  if (gd < CRATER.r + 60) { /* goal itself in/near the pit: pull it to the rim */
    const a = Math.atan2(goal.y - CRATER.y, goal.x - CRATER.x);
    gx = CRATER.x + Math.cos(a) * (CRATER.r + 85);
    gy = CRATER.y + Math.sin(a) * (CRATER.r + 85);
    goal = { x: gx, y: gy, reverse: goal.reverse };
  }
  const dx = gx - e.x, dy = gy - e.y, len2 = dx * dx + dy * dy || 1;
  const tt = clamp(((CRATER.x - e.x) * dx + (CRATER.y - e.y) * dy) / len2, 0, 1);
  const px = e.x + dx * tt, py = e.y + dy * tt;
  if (Math.hypot(CRATER.x - px, CRATER.y - py) > CRATER.r + 62) return goal;
  if (craterDist(e.x, e.y) < CRATER.r + 70) return goal; /* already at rim: let probes handle it */
  const side = Math.sign(dx * (CRATER.y - e.y) - dy * (CRATER.x - e.x)) || 1;
  const a = Math.atan2(e.y - CRATER.y, e.x - CRATER.x) + side * 1.15;
  const detour = { x: CRATER.x + Math.cos(a) * (CRATER.r + 105),
    y: CRATER.y + Math.sin(a) * (CRATER.r + 105), reverse: goal.reverse };
  return craterDist(e.x, e.y) > CRATER.r + 130 && Math.hypot(detour.x - e.x, detour.y - e.y) > 70
    ? detour : goal;
}
const craterProbeBlocked = (e, x, y) => {
  const pd = craterDist(x, y);
  return pd < CRATER.r + 16 && pd < craterDist(e.x, e.y) - 3;
};
const NORMANDY_OBSTACLES = [
  { x:0, y:292, w:410, h:18, kind:"wall" }, { x:750, y:292, w:540, h:18, kind:"wall" }, { x:1630, y:292, w:770, h:18, kind:"wall" },
  { x:900, y:360, w:62, h:44, kind:"bunker" }, { x:1744, y:354, w:62, h:44, kind:"bunker" },
  { x:110, y:570, w:230, h:24, kind:"stonewall" }, { x:860, y:570, w:160, h:24, kind:"stonewall" }, { x:1620, y:550, w:210, h:24, kind:"stonewall" },
  { x:110, y:1020, w:210, h:24, kind:"stonewall" }, { x:760, y:1020, w:150, h:24, kind:"stonewall" }, { x:1680, y:1030, w:210, h:24, kind:"stonewall" },
  { x:860, y:1250, w:200, h:24, kind:"stonewall" }, { x:1560, y:1350, w:190, h:24, kind:"stonewall" },
  { x:915, y:605, w:92, h:64, kind:"house" }, { x:1430, y:620, w:88, h:62, kind:"house" },
  { x:920, y:1015, w:90, h:62, kind:"house" }, { x:1420, y:1020, w:96, h:64, kind:"house" },
  { x:260, y:1196, w:90, h:60, kind:"house" }, { x:1846, y:706, w:88, h:60, kind:"house" },
  /* --- hiding spots / cover (along lane edges, lanes stay wide) --- */
  /* stone-wall pockets: U-shaped alcoves, open on one side */
  { x:150, y:720, w:150, h:22, kind:"stonewall" }, { x:150, y:720, w:22, h:92, kind:"stonewall" }, { x:278, y:720, w:22, h:92, kind:"stonewall" },
  { x:1980, y:545, w:150, h:22, kind:"stonewall" }, { x:1980, y:545, w:22, h:92, kind:"stonewall" }, { x:2108, y:545, w:22, h:92, kind:"stonewall" },
  { x:420, y:1250, w:22, h:92, kind:"stonewall" }, { x:548, y:1250, w:22, h:92, kind:"stonewall" }, { x:420, y:1340, w:150, h:22, kind:"stonewall" },
  { x:2140, y:1290, w:22, h:92, kind:"stonewall" }, { x:2268, y:1290, w:22, h:92, kind:"stonewall" }, { x:2140, y:1380, w:150, h:22, kind:"stonewall" },
  /* sandbag walls */
  { x:610, y:742, w:112, h:20, kind:"sandbag" }, { x:1506, y:772, w:112, h:20, kind:"sandbag" },
  { x:1050, y:452, w:100, h:20, kind:"sandbag" }, { x:990, y:1162, w:100, h:20, kind:"sandbag" },
  { x:1500, y:1180, w:112, h:20, kind:"sandbag" }, { x:560, y:1210, w:100, h:20, kind:"sandbag" },
  /* stone walls */
  { x:414, y:872, w:18, h:76, kind:"stonewall" }, { x:1912, y:872, w:18, h:104, kind:"stonewall" },
  { x:1300, y:440, w:100, h:20, kind:"stonewall" }, { x:1120, y:1430, w:100, h:20, kind:"stonewall" },
  /* ruined building corners */
  { x:712, y:912, w:76, h:56, kind:"ruin" }, { x:1612, y:632, w:76, h:56, kind:"ruin" },
  { x:228, y:872, w:72, h:54, kind:"ruin" }, { x:2152, y:1172, w:76, h:56, kind:"ruin" },
  /* haystacks */
  { x:500, y:700, w:46, h:46, kind:"haystack" }, { x:1660, y:880, w:46, h:46, kind:"haystack" },
  { x:872, y:1142, w:46, h:46, kind:"haystack" }, { x:1440, y:1330, w:46, h:46, kind:"haystack" },
  { x:202, y:422, w:46, h:46, kind:"haystack" }, { x:1986, y:390, w:46, h:46, kind:"haystack" },
  /* wrecked tank hulls */
  { x:612, y:548, w:76, h:40, kind:"wreck" }, { x:1460, y:960, w:76, h:40, kind:"wreck" },
  { x:716, y:796, w:76, h:40, kind:"wreck" }, { x:1960, y:600, w:76, h:40, kind:"wreck" },
  /* crater pits + trench lines: drive IN to hide (not solid) */
  { x:780, y:450, w:100, h:72, kind:"crater" }, { x:1470, y:585, w:100, h:74, kind:"crater" },
  { x:560, y:1180, w:104, h:74, kind:"crater" }, { x:1960, y:860, w:104, h:74, kind:"crater" },
  { x:420, y:960, w:170, h:34, kind:"trench" }, { x:1580, y:850, w:160, h:34, kind:"trench" },
  { x:980, y:1420, w:180, h:34, kind:"trench" }, { x:1020, y:415, w:150, h:34, kind:"trench" },
  /* --- tactical layer: elevated hills (drive up, hull-down crest), embankments,
     concrete barriers, anti-tank hedgehogs / dragon's teeth. Three routes:
     north beach long-range lane, fortified village centre, south field flank,
     cross-linked at x~650 / 1250 / 1850. Every blocker leaves a flank gap. --- */
  { x:620, y:430, w:260, h:170, kind:"hill" }, { x:1520, y:1010, w:260, h:170, kind:"hill" },
  { x:900, y:430, w:200, h:110, kind:"hill" },
  { x:800, y:760, w:150, h:26, kind:"embankment" }, { x:1420, y:900, w:150, h:26, kind:"embankment" },
  { x:760, y:1080, w:26, h:140, kind:"embankment" }, { x:1620, y:740, w:26, h:140, kind:"embankment" },
  { x:640, y:876, w:100, h:18, kind:"barrier" }, { x:1606, y:796, w:100, h:18, kind:"barrier" },
  { x:1320, y:1160, w:18, h:84, kind:"barrier" }, { x:1420, y:560, w:90, h:18, kind:"barrier" },
  { x:872, y:612, w:32, h:32, kind:"hedgehog" }, { x:1528, y:676, w:32, h:32, kind:"hedgehog" },
  { x:572, y:972, w:32, h:32, kind:"hedgehog" }, { x:1836, y:972, w:32, h:32, kind:"hedgehog" },
  { x:1022, y:1276, w:32, h:32, kind:"hedgehog" }, { x:1478, y:428, w:32, h:32, kind:"hedgehog" },
  { x:320, y:730, w:76, h:22, kind:"teeth" }, { x:1924, y:1264, w:80, h:22, kind:"teeth" },
  { x:2076, y:776, w:22, h:76, kind:"teeth" }, { x:272, y:1096, w:22, h:76, kind:"teeth" },
];
/* solid = tanks cannot enter; crater/trench are enterable hiding pits */
const SOLID_KINDS = new Set(["wall", "bunker", "house", "hedge", "sandbag", "stonewall", "ruin", "haystack", "wreck",
  "sandstone", "rock", "tower", "fueltank", "pipeline", "warehouse", "barrier", "hedgehog", "teeth"]);
const COVER_KINDS = new Set(["sandbag", "stonewall", "ruin", "haystack", "wreck", "crater", "trench",
  "rock", "tower", "pipeline", "dune", "hill", "embankment", "barrier", "hedgehog", "teeth",
  "house", "sandstone", "warehouse", "bunker", "wall"]); /* buildings/concrete hide you too */
/* obstacle heights (world units): drive height-aware LOS, shell flight,
   hull-down cover and the 3D renderer. Low cover (<28) hides the hull
   but not the turret: sightlines pass, shells pass, damage is cut. */
const OBSTACLE_HEIGHT = { house:95, sandstone:78, warehouse:72, tower:118, rock:92, bunker:42, wall:34,
  ruin:52, hedge:30, haystack:36, wreck:28, fueltank:64, pipeline:18, stonewall:20, sandbag:14,
  barrier:18, hedgehog:16, teeth:14, hill:26, embankment:12, dune:10, crater:-4, trench:-5 };
const LOW_COVER = new Set(["barrier", "sandbag", "stonewall", "embankment", "hedgehog", "teeth", "pipeline"]);
const NORMANDY_TREES = (() => {
  const trees = []; let s = 19440606;
  const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  for (let i = 0; i < 26; i++) {
    const x = 60 + rnd() * (WORLD.w - 120), y = 360 + rnd() * (WORLD.h - 440);
    if (NORMANDY_OBSTACLES.some((o) => x > o.x - 40 && x < o.x + o.w + 40 && y > o.y - 40 && y < o.y + o.h + 40)) continue;
    if (Math.abs(x - 1200) < 300 && Math.abs(y - 820) < 270) continue;
    if (Math.hypot(x - 520, y - 470) < 230) continue;
    if (Math.hypot(x - 1900, y - 1120) < 230) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.y - y) < 225)) continue;
    trees.push({ x, y, r: 16 + rnd() * 14 });
  }
  /* deliberate tree-cluster hiding groves */
  const groves = [[980,520],[1018,556],[1420,1080],[1458,1114],
    [240,1320],[2180,760],[560,640],[1760,1240]];
  for (const gp of groves) {
    const x = gp[0], y = gp[1];
    if (NORMANDY_OBSTACLES.some((o) => x > o.x - 34 && x < o.x + o.w + 34 && y > o.y - 34 && y < o.y + o.h + 34)) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.y - y) < 44)) continue;
    trees.push({ x, y, r: 21 });
  }
  return trees;
})();
const OBSTACLE_HP = { hedge:150, wall:520, bunker:950, house:680, sandbag:240, stonewall:420, ruin:560, haystack:90, wreck:700, crater:99999, trench:99999,
  sandstone:620, rock:99999, tower:420, fueltank:120, pipeline:300, warehouse:760, dune:99999,
  hill:99999, embankment:99999, barrier:380, hedgehog:260, teeth:300 };
const TREE_HP = 95;
const NORMANDY_ZONES = [
  { id:"A", name:"Beachhead", x:700, y:470, r:115 },
  { id:"B", name:"Village", x:1200, y:1140, r:125 },
  { id:"C", name:"Crossroads", x:1850, y:1180, r:115 },
];
const NORMANDY_ROADS = [
  { pts:[[580,250],[580,470],[820,700],[860,900],[1020,980],[1240,1080],[1450,1060],[1560,1010],[1850,1180],[2200,1400]], w:62 },
  { pts:[[1460,250],[1460,480],[1330,640],[1240,560]], w:54 },
  { pts:[[120,1450],[700,1330],[1195,1100],[1850,1180],[2330,1120]], w:54 },
  { pts:[[260,330],[900,345],[1700,340],[2330,360]], w:48 },
];
/* seeded ground decor: grass/dirt patches, field fences (purely visual) */
const NORMANDY_DECOR = (() => {
  let seed = 6061944;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const patches = [];
  for (let i = 0; i < 260; i++) {
    patches.push({ x: 40 + rnd() * (WORLD.w - 80), y: 345 + rnd() * (WORLD.h - 400),
      r: 26 + rnd() * 74, kind: rnd(), a: rnd() * Math.PI });
  }
  const tufts = [];
  for (let i = 0; i < 340; i++) tufts.push({ x: 30 + rnd() * (WORLD.w - 60), y: 345 + rnd() * (WORLD.h - 390), k: rnd() });
  const fences = [
    [180,760,520,760],[1880,880,2260,880],[300,1420,300,1080],[2080,1420,2080,1180],
    [560,420,560,700],[1840,420,1840,640],[900,1420,1400,1420],[120,900,430,900],
  ];
  return { patches, tufts, fences };
})();

/* ================================================================
   Maps: data-driven battlefields. OBSTACLES / TREES / ZONES /
   ROADS / GROUND_DECOR / COVER_SPOTS / KIT_SPOTS / CONVOY_ROUTES
   are active-map pointers swapped by setMap(); every system
   (collision, LOS, hiding, shells, AI, minimap, rendering)
   reads the pointers, so both maps share all mechanics.
   ================================================================ */
const DESERT_OBSTACLES = [
  /* --- mountain ring (boundary rocks) --- */
  { x:60, y:64, w:340, h:52, kind:"rock" }, { x:460, y:64, w:300, h:52, kind:"rock" },
  { x:1640, y:64, w:360, h:52, kind:"rock" }, { x:2060, y:64, w:300, h:52, kind:"rock" },
  { x:36, y:180, w:52, h:300, kind:"rock" }, { x:36, y:900, w:52, h:260, kind:"rock" },
  { x:2312, y:700, w:52, h:320, kind:"rock" }, { x:2312, y:1450, w:52, h:120, kind:"rock" },
  { x:200, y:1520, w:420, h:52, kind:"rock" }, { x:900, y:1520, w:460, h:52, kind:"rock" },
  { x:1600, y:1520, w:420, h:52, kind:"rock" },
  /* --- Zone A: Desert Village (west) --- */
  { x:232, y:624, w:96, h:68, kind:"sandstone" }, { x:500, y:612, w:100, h:70, kind:"sandstone" },
  { x:252, y:868, w:92, h:66, kind:"sandstone" }, { x:510, y:878, w:96, h:68, kind:"sandstone" },
  { x:664, y:684, w:88, h:64, kind:"sandstone" }, { x:664, y:896, w:82, h:60, kind:"ruin" },
  { x:576, y:584, w:50, h:50, kind:"tower" },
  { x:446, y:976, w:62, h:44, kind:"bunker" },
  { x:764, y:692, w:18, h:62, kind:"sandbag" }, { x:764, y:886, w:18, h:62, kind:"sandbag" },
  { x:146, y:692, w:18, h:62, kind:"sandbag" }, { x:146, y:886, w:18, h:62, kind:"sandbag" },
  { x:356, y:744, w:16, h:48, kind:"sandbag" },
  { x:784, y:924, w:80, h:42, kind:"wreck" },
  { x:300, y:1020, w:100, h:72, kind:"crater" }, { x:520, y:1000, w:170, h:34, kind:"trench" },
  { x:530, y:370, w:76, h:54, kind:"ruin" }, { x:676, y:244, w:82, h:58, kind:"rock" },
  { x:760, y:560, w:160, h:34, kind:"trench" },
  /* --- Zone B: Military Base (north-east) --- */
  { x:1720, y:220, w:210, h:18, kind:"wall" }, { x:2110, y:220, w:180, h:18, kind:"wall" },
  { x:1720, y:622, w:170, h:18, kind:"wall" }, { x:2090, y:622, w:200, h:18, kind:"wall" },
  { x:1720, y:220, w:18, h:124, kind:"wall" }, { x:1720, y:516, w:18, h:124, kind:"wall" },
  { x:2272, y:220, w:18, h:420, kind:"wall" },
  { x:1762, y:252, w:50, h:50, kind:"tower" }, { x:2196, y:258, w:50, h:50, kind:"tower" },
  { x:1896, y:276, w:104, h:64, kind:"sandstone" },
  { x:2124, y:346, w:112, h:70, kind:"warehouse" },
  { x:2196, y:552, w:62, h:42, kind:"bunker" },
  { x:2212, y:462, w:60, h:60, kind:"fueltank" },
  { x:2036, y:286, w:100, h:18, kind:"stonewall" },
  { x:1780, y:560, w:96, h:18, kind:"sandbag" },
  { x:1600, y:430, w:34, h:170, kind:"trench" }, { x:1580, y:620, w:100, h:72, kind:"crater" },
  { x:1624, y:274, w:72, h:38, kind:"wreck" }, { x:1484, y:516, w:96, h:18, kind:"sandbag" },
  /* --- Zone C: Rocky Canyon (north-centre, winding S) --- */
  { x:812, y:102, w:276, h:72, kind:"rock" }, { x:1274, y:92, w:276, h:76, kind:"rock" },
  { x:916, y:292, w:232, h:68, kind:"rock" }, { x:1354, y:282, w:168, h:72, kind:"rock" },
  { x:796, y:462, w:212, h:64, kind:"rock" }, { x:1204, y:472, w:272, h:68, kind:"rock" },
  { x:748, y:212, w:62, h:156, kind:"rock" }, { x:1588, y:196, w:56, h:176, kind:"rock" },
  { x:1012, y:188, w:96, h:44, kind:"rock", ledge:true },
  { x:1396, y:376, w:88, h:40, kind:"rock", ledge:true },
  { x:1032, y:238, w:84, h:16, kind:"sandbag" },
  { x:1140, y:176, w:76, h:40, kind:"wreck" },
  { x:1240, y:400, w:160, h:34, kind:"trench" },
  { x:860, y:560, w:100, h:70, kind:"crater" },
  /* --- centre crossroads / abandoned outpost --- */
  { x:920, y:760, w:80, h:58, kind:"ruin" }, { x:1400, y:760, w:96, h:62, kind:"sandstone" },
  { x:1330, y:1030, w:62, h:44, kind:"bunker" },
  { x:940, y:920, w:104, h:18, kind:"sandbag" },
  { x:1484, y:604, w:18, h:92, kind:"stonewall" },
  { x:884, y:700, w:80, h:42, kind:"wreck" },
  { x:1450, y:860, w:100, h:72, kind:"crater" },
  { x:1020, y:1020, w:170, h:34, kind:"trench" },
  /* --- Zone D: Open Desert (south-centre) --- */
  { x:850, y:1000, w:280, h:100, kind:"dune" }, { x:1300, y:1010, w:300, h:105, kind:"dune" },
  { x:1000, y:1400, w:300, h:110, kind:"dune" }, { x:1500, y:1410, w:280, h:100, kind:"dune" },
  { x:620, y:1080, w:190, h:85, kind:"dune" },
  { x:744, y:1144, w:132, h:18, kind:"stonewall" }, { x:1124, y:1114, w:18, h:96, kind:"stonewall" },
  { x:1624, y:1104, w:132, h:18, kind:"stonewall" },
  { x:1004, y:1196, w:96, h:18, kind:"sandbag" }, { x:1420, y:1220, w:100, h:18, kind:"sandbag" },
  { x:860, y:1170, w:80, h:42, kind:"wreck" }, { x:1584, y:1184, w:80, h:42, kind:"wreck" },
  { x:1150, y:1380, w:104, h:74, kind:"crater" }, { x:720, y:1420, w:180, h:34, kind:"trench" },
  { x:1704, y:1004, w:80, h:58, kind:"ruin" }, { x:664, y:944, w:62, h:42, kind:"bunker" },
  { x:828, y:1348, w:46, h:46, kind:"haystack" }, { x:1388, y:1168, w:46, h:46, kind:"haystack" },
  { x:544, y:1064, w:82, h:58, kind:"rock" }, { x:1724, y:1156, w:88, h:58, kind:"rock" },
  /* --- Zone E: Abandoned Oil Refinery (south-east) --- */
  { x:1864, y:924, w:142, h:84, kind:"warehouse" }, { x:2144, y:944, w:132, h:80, kind:"warehouse" },
  { x:1892, y:1136, w:76, h:76, kind:"fueltank" }, { x:2120, y:1100, w:76, h:76, kind:"fueltank" },
  { x:2210, y:1170, w:68, h:68, kind:"fueltank" },
  { x:1872, y:1044, w:132, h:20, kind:"pipeline" }, { x:2128, y:1044, w:132, h:20, kind:"pipeline" },
  { x:1978, y:1236, w:20, h:110, kind:"pipeline" },
  { x:2254, y:864, w:46, h:46, kind:"tower" },
  { x:1794, y:1180, w:18, h:72, kind:"sandbag" },
  { x:2164, y:1296, w:80, h:58, kind:"ruin" },
  { x:2056, y:1400, w:80, h:42, kind:"wreck" },
  { x:1840, y:1360, w:170, h:34, kind:"trench" },
  /* --- oasis / blue outpost (south-west) --- */
  { x:82, y:1346, w:18, h:96, kind:"sandbag" },
  { x:82, y:1034, w:82, h:58, kind:"rock" },
  { x:430, y:1080, w:100, h:72, kind:"crater" },
  /* --- tactical layer: rocky elevated plateaus (hull-down crests), embankments,
     concrete barriers, hedgehogs / dragon's teeth at chokes (always flankable).
     Routes: north canyon->base, fortified centre village->crossroads,
     south open-desert flank; cross-links at village / crossroads / refinery. --- */
  { x:980, y:1080, w:300, h:180, kind:"hill" }, { x:560, y:1160, w:240, h:160, kind:"hill" },
  { x:1580, y:700, w:240, h:160, kind:"hill" }, { x:900, y:560, w:150, h:90, kind:"hill" },
  { x:800, y:760, w:26, h:130, kind:"embankment" }, { x:1900, y:660, w:150, h:26, kind:"embankment" },
  { x:1760, y:1080, w:26, h:140, kind:"embankment" }, { x:1120, y:560, w:140, h:26, kind:"embankment" },
  { x:880, y:880, w:104, h:16, kind:"barrier" }, { x:1674, y:844, w:16, h:96, kind:"barrier" },
  { x:520, y:1020, w:96, h:16, kind:"barrier" }, { x:2074, y:736, w:104, h:16, kind:"barrier" },
  { x:840, y:752, w:32, h:32, kind:"hedgehog" }, { x:2040, y:660, w:32, h:32, kind:"hedgehog" },
  { x:1804, y:984, w:32, h:32, kind:"hedgehog" }, { x:1148, y:288, w:32, h:32, kind:"hedgehog" },
  { x:1340, y:1310, w:32, h:32, kind:"hedgehog" }, { x:244, y:1064, w:32, h:32, kind:"hedgehog" },
  { x:612, y:724, w:20, h:56, kind:"teeth" }, { x:1864, y:856, w:80, h:22, kind:"teeth" },
  { x:1540, y:560, w:80, h:22, kind:"teeth" }, { x:916, y:1436, w:80, h:22, kind:"teeth" },
];
const DESERT_PALMS = [
  [180,1160,22],[300,1060,19],[520,1160,21],[560,1240,18],[170,1470,20],[620,1470,19],[470,1470,18],[120,1280,19],
  [210,600,20],[660,600,19],[160,980,21],[700,980,18],[380,540,18],[560,1010,19],
  [1060,600,21],[1360,640,19],[1280,540,18],[1000,670,19],[1500,640,20],
  [820,620,19],[1540,660,18],[1290,330,17],[1240,450,17],
  [1840,880,19],[2280,1420,20],[900,960,17],[1660,1180,17],[700,1340,18],[1340,1360,17],
  [1660,360,19],[1520,860,18],[260,340,18],[520,240,17],[2100,780,18],[900,1480,17],
].filter((p, i) => i % 3 !== 2).map((p) => ({ x:p[0], y:p[1], r:p[2] }));
const DESERT_ZONES = [
  { id:"A", name:"Desert Village", x:450, y:820, r:125 },
  { id:"B", name:"Military Base", x:2000, y:430, r:125 },
  { id:"C", name:"Oil Refinery", x:2050, y:1240, r:125 },
];
const DESERT_ROADS = [
  { pts:[[120,820],[450,820],[850,820],[900,900],[1080,980],[1300,1010],[1500,920],[1650,800],[1800,700],[1990,660],[2000,560]], w:64 },
  { pts:[[450,820],[450,560],[620,520],[850,600],[1050,540],[1350,540],[1560,590],[1720,435],[1900,435]], w:54 },
  { pts:[[320,1300],[900,1300],[1400,1300],[1900,1300],[1855,1150]], w:58 },
  { pts:[[320,1300],[230,1080],[230,820],[450,820]], w:54 },
  { pts:[[1200,1040],[1200,1120],[1200,1300]], w:52 },
  { pts:[[1550,760],[1800,920],[1855,1150]], w:52 },
  { pts:[[1175,150],[1175,260],[1245,380],[1100,520],[1200,540]], w:50 },
];

/* seeded desert ground decor: sand patches, dry tufts, stone lines */
const DESERT_DECOR = (() => {
  let seed = 19910117;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const patches = [];
  for (let i = 0; i < 250; i++) {
    patches.push({ x: 40 + rnd() * (WORLD.w - 80), y: 90 + rnd() * (WORLD.h - 150),
      r: 30 + rnd() * 88, kind: rnd(), a: rnd() * Math.PI });
  }
  const tufts = [];
  for (let i = 0; i < 320; i++) tufts.push({ x: 30 + rnd() * (WORLD.w - 60), y: 90 + rnd() * (WORLD.h - 140), k: rnd() });
  const fences = [
    [820,660,1120,660],[1500,900,1780,900],[620,1180,620,1420],[1880,760,2200,760],
  ];
  return { patches, tufts, fences };
})();
const MAPS = {
  normandy: {
    id: "normandy", name: "Normandy", icon: "🏰",
    tagline: "Stone walls, village and beachhead",
    desc: "Dry fields, stone walls, a stone village and the Channel beach in realistic colour. Rain and fog roll in.",
    obstacles: NORMANDY_OBSTACLES, trees: NORMANDY_TREES, zones: NORMANDY_ZONES,
    roads: NORMANDY_ROADS, decor: NORMANDY_DECOR,
    pocketSpots: [[225,786],[2055,611],[495,1300],[2215,1340]],
    minY: 178, guardY: 335, coverMinY: 380, kitMinY: 360, artyMinY: 360, supplyMinY: 420, ambushMinY: 380,
    sandSlow: 1, weatherSet: ["clear", "fog", "rain", "dust"],
    spawns: { blue: [[340,520],[440,605],[540,520]], red: [[2060,1010],[1960,1105],[1860,1010]] },
    hull: { blue: 0.6, red: Math.PI + 0.6 },
    extract: { blue: { x:430, y:520 }, red: { x:1970, y:1080 } },
    crates: { blue: [[420,620],[300,450],[520,380]], red: [[1980,980],[2100,1150],[1880,1250]] },
    kitSpots: [[700,470],[980,820],[1850,1180],[520,1080],[1500,640],[900,1250],[1750,450],[380,820]],
    barrels: [[640,640],[905,760],[1500,640],[1750,900],[520,1080],[1100,1120],[2050,760],[380,820],[1350,420],[820,420],[1900,1300],[650,1400]],
    ltsSpots: [[350,500],[2050,500],[350,1350],[2050,1350],[1200,420],[700,1250],[1750,700]],
    ffaSpawns: [[350,500],[2050,500],[350,1350],[2050,1350],[1200,450],[700,1250],[1750,700],[520,820],[1900,1250],[900,520],[1500,1350],[1200,1100]],
    bossSpawn: [1750, 820],
    survivalSpots: [[2050,500],[2050,1150],[1500,420],[1200,1350]],
    convoyRoutes: [
      [[580,300],[580,470],[820,700],[860,900],[1020,980],[1240,1080],[1450,1060],[1560,1010],[1850,1180]],
      [[580,300],[580,470],[700,900],[760,1280],[1300,1330],[1850,1180]],
    ],
    truckStart: { x:580, y:300, angle:Math.PI / 2, stepX:-8, stepY:95 },
    convoyDestName: "the crossroads",
    baseCenters: { blue: [430,560], red: [1970,1040] },
    ambientStructures: [
      { id:"f-a", kind:"fence", team:"blue", x:820, y:880, w:110, h:14, hp:130, maxHp:130, reload:0, label:"Fence" },
      { id:"f-b", kind:"fence", team:"red", x:1540, y:716, w:110, h:14, hp:130, maxHp:130, reload:0, label:"Fence" },
      { id:"f-c", kind:"fence", team:"blue", x:986, y:1246, w:14, h:96, hp:130, maxHp:130, reload:0, label:"Fence" },
      { id:"radar-mid", kind:"radar", team:"red", x:1210, y:540, w:50, h:50, hp:600, maxHp:600, reload:0, label:"Radar post" },
    ],
    shrinkCenter: [1200, 800],
    zoneLabels: [],
    routes: [
      { id:"north", name:"Beach lane", role:"open", pts:[[430,520],[800,512],[1200,512],[1540,500],[1820,500],[1980,700],[2060,1010]] },
      { id:"centre", name:"Village road", role:"fortified", pts:[[430,620],[720,760],[880,940],[1080,1040],[1350,1040],[1560,960],[1600,1120],[1850,1180],[2060,1010]] },
      { id:"south", name:"Bocage flank", role:"flank", pts:[[430,700],[520,1080],[760,1220],[980,1420],[1400,1300],[1850,1180],[2060,1010]] },
    ],
  },
  desert: {
    id: "desert", name: "Operation: Desert Storm", icon: "🌵",
    tagline: "Village · military base · canyon · dunes · oil refinery",
    desc: "Bleached sandstone village, fortified base, winding canyon, open dunes and an explosive refinery in stylized realism. Sand slows you off-road; sandstorms kill visibility.",
    obstacles: DESERT_OBSTACLES, trees: DESERT_PALMS, zones: DESERT_ZONES,
    roads: DESERT_ROADS, decor: DESERT_DECOR,
    pocketSpots: [[450,760],[2000,430],[1200,540],[2055,1150]],
    minY: 64, guardY: 150, coverMinY: 130, kitMinY: 110, artyMinY: 120, supplyMinY: 160, ambushMinY: 140,
    sandSlow: 0.87, weatherSet: ["clear", "clear", "dust", "sandstorm"],
    spawns: { blue: [[300,1300],[400,1380],[220,1210]], red: [[2050,330],[2140,460],[1960,540]] },
    hull: { blue: -0.5, red: Math.PI - 0.5 },
    extract: { blue: { x:320, y:1300 }, red: { x:2000, y:430 } },
    crates: { blue: [[450,760],[320,1180],[600,980]], red: [[1900,430],[2100,470],[2050,1240]] },
    kitSpots: [[450,820],[2000,430],[2075,990],[1200,540],[1200,1240],[1200,360],[320,1180],[900,620]],
    barrels: [[1860,600],[2220,600],[1960,1080],[2140,1080],[2060,1240],[420,760],[1200,360],[1420,700],[1100,1280],[1600,1180],[460,1240],[700,520]],
    ltsSpots: [[450,820],[2050,330],[1200,360],[320,1300],[2050,1240],[980,820],[1200,1240]],
    ffaSpawns: [[450,820],[2050,330],[320,1300],[2050,1240],[1200,360],[1200,1240],[2000,430],[700,620],[1600,820],[900,1300],[2140,460],[980,820]],
    bossSpawn: [1250, 1180],
    survivalSpots: [[1200,300],[2050,330],[2050,1240],[900,420]],
    convoyRoutes: [
      [[300,820],[450,820],[850,820],[900,900],[1080,980],[1300,1010],[1500,920],[1650,800],[1800,700],[1990,660],[2000,560]],
      [[300,820],[230,820],[230,1080],[320,1300],[900,1300],[1400,1300],[1900,1300],[1855,1150],[1800,920],[1550,760],[1800,700],[1990,660],[2000,560]],
    ],
    truckStart: { x:300, y:820, angle:0, stepX:-85, stepY:0 },
    convoyDestName: "the military base",
    baseCenters: { blue: [330,1300], red: [2020,430] },
    ambientStructures: [
      { id:"f-a", kind:"fence", team:"blue", x:736, y:916, w:14, h:96, hp:130, maxHp:130, reload:0, label:"Fence" },
      { id:"f-b", kind:"fence", team:"red", x:1688, y:1080, w:14, h:96, hp:130, maxHp:130, reload:0, label:"Fence" },
      { id:"f-c", kind:"fence", team:"blue", x:1064, y:1064, w:110, h:14, hp:130, maxHp:130, reload:0, label:"Fence" },
      { id:"radar-mid", kind:"radar", team:"red", x:1080, y:470, w:50, h:50, hp:600, maxHp:600, reload:0, label:"Radar post" },
    ],
    shrinkCenter: [1200, 800],
    zoneLabels: [
      { id:"A", name:"Village", x:450, y:600 }, { id:"B", name:"Military Base", x:2000, y:255 },
      { id:"C", name:"Canyon", x:1200, y:250 }, { id:"D", name:"Open Desert", x:1200, y:990 },
      { id:"E", name:"Refinery", x:2050, y:905 },
    ],
    routes: [
      { id:"north", name:"Canyon run", role:"flank", pts:[[320,1300],[450,820],[450,560],[700,415],[1100,415],[1180,415],[1250,240],[1555,200],[1555,430],[1650,430],[2000,430]] },
      { id:"centre", name:"Village road", role:"fortified", pts:[[320,1300],[450,820],[850,820],[920,920],[1100,1000],[1350,980],[1550,840],[1950,700],[2000,560],[2000,430]] },
      { id:"south", name:"Open desert", role:"open", pts:[[320,1300],[680,1240],[1060,1240],[1600,1300],[1900,1300],[1900,1380],[2080,1380],[2080,1240],[2000,760],[2000,430]] },
    ],
  },
};
const mapById = (id) => MAPS[id] || MAPS.normandy;
/* active-map pointers (swapped by setMap) */
let CURMAP = MAPS.normandy;
let OBSTACLES = CURMAP.obstacles, TREES = CURMAP.trees, ZONES = CURMAP.zones;
let ROADS = CURMAP.roads, GROUND_DECOR = CURMAP.decor, COVER_SPOTS = [];
let KIT_SPOTS = CURMAP.kitSpots, CONVOY_ROUTES = CURMAP.convoyRoutes;
let MP_FFA_SPAWNS = CURMAP.ffaSpawns;
/* ================================================================
   Ground detail scattered over both maps: pebbles, rubble,
   shell craters and track ruts only.
   Purely visual (never solid, never block lanes): placement keeps
   clear of roads, AI routes, spawns, zones and kit spots, and the
   merged static geometry is quality-gated. Deterministic per map.
   ================================================================ */
/* Only purposeful ground detail survives: stones, rubble, old shell
   craters and track ruts. No bushes, grass tufts or small clutter. */
const PROP_TYPES = {
  normandy: [["pebble", 34], ["rubble", 26], ["crater", 18], ["ruts", 22]],
  desert: [["pebble", 36], ["rubble", 24], ["crater", 18], ["ruts", 22]],
};
const PROP_MEDIUM = new Set([]);
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
  const tt = clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
  return Math.hypot(px - (ax + dx * tt), py - (ay + dy * tt));
}
function generateProps(map) {
  let seed = map.id === "desert" ? 19910117 : 19440606;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const types = PROP_TYPES[map.id] || PROP_TYPES.normandy;
  const totalW = types.reduce((s, x) => s + x[1], 0);
  const pickType = () => {
    let r = rnd() * totalW;
    for (const [name, w] of types) { r -= w; if (r <= 0) return name; }
    return types[0][0];
  };
  const solids = map.obstacles.filter((o) => SOLID_KINDS.has(o.kind));
  const keepOut = [[CRATER.x, CRATER.y, CRATER.r + 46]];
  for (const z of map.zones) keepOut.push([z.x, z.y, 120]);
  for (const s of map.kitSpots) keepOut.push([s[0], s[1], 86]);
  for (const b of map.barrels) keepOut.push([b[0], b[1], 46]);
  for (const team of ["blue", "red"]) {
    for (const s of map.spawns[team]) keepOut.push([s[0], s[1], 96]);
    keepOut.push([map.extract[team].x, map.extract[team].y, 96]);
    keepOut.push([map.baseCenters[team][0], map.baseCenters[team][1], 190]);
    for (const c of map.crates[team]) keepOut.push([c[0], c[1], 70]);
  }
  const clear = (x, y, medium) => {
    if (x < 36 || x > WORLD.w - 36 || y < map.minY + 30 || y > WORLD.h - 36) return false;
    for (const o of solids)
      if (x > o.x - 13 && x < o.x + o.w + 13 && y > o.y - 13 && y < o.y + o.h + 13) return false;
    for (const st of map.ambientStructures)
      if (x > st.x - 16 && x < st.x + st.w + 16 && y > st.y - 16 && y < st.y + st.h + 16) return false;
    for (const tr of map.trees) if (Math.hypot(x - tr.x, y - tr.y) < 30) return false;
    for (const [kx, ky, kr] of keepOut) if (Math.hypot(x - kx, y - ky) < kr) return false;
    const roadClear = medium ? 46 : 26;
    for (const road of map.roads)
      for (let i = 0; i < road.pts.length - 1; i++)
        if (segDist(x, y, road.pts[i][0], road.pts[i][1], road.pts[i + 1][0], road.pts[i + 1][1]) < road.w / 2 + roadClear - 26) return false;
    const routeClear = medium ? 48 : 30;
    for (const route of map.routes)
      for (let i = 0; i < route.pts.length - 1; i++)
        if (segDist(x, y, route.pts[i][0], route.pts[i][1], route.pts[i + 1][0], route.pts[i + 1][1]) < routeClear) return false;
    return true;
  };
  const props = [];
  let attempts = 0;
  while (props.length < 150 && attempts < 4000) {
    attempts++;
    const type = pickType();
    const medium = PROP_MEDIUM.has(type);
    const mode = rnd();
    let x, y, ang = rnd() * Math.PI * 2;
    if (mode < 0.27 && solids.length) {
      /* clustered against building / obstacle edges: crates, barrels,
         bottles, rubble where people actually left them */
      const o = solids[Math.floor(rnd() * solids.length)];
      const side = Math.floor(rnd() * 4), off = 18 + rnd() * 26;
      if (side === 0) { x = o.x + rnd() * o.w; y = o.y - off; }
      else if (side === 1) { x = o.x + rnd() * o.w; y = o.y + o.h + off; }
      else if (side === 2) { x = o.x - off; y = o.y + rnd() * o.h; }
      else { x = o.x + o.w + off; y = o.y + rnd() * o.h; }
      if (["crate", "barrel", "bottles", "rubble", "sandpile", "pot", "pallet"].indexOf(type) < 0 && rnd() < 0.6) continue;
    } else if (mode < 0.47) {
      /* along road edges: signs, fences, stones, shrubs, ruts */
      const road = map.roads[Math.floor(rnd() * map.roads.length)];
      const i = Math.floor(rnd() * (road.pts.length - 1));
      const ax = road.pts[i][0], ay = road.pts[i][1], bx = road.pts[i + 1][0], by = road.pts[i + 1][1];
      const tt = rnd(), segAng = Math.atan2(by - ay, bx - ax);
      const side = rnd() < 0.5 ? 1 : -1;
      const off = road.w / 2 + (medium ? 30 : 14) + rnd() * 34;
      x = ax + (bx - ax) * tt + Math.cos(segAng + Math.PI / 2) * off * side;
      y = ay + (by - ay) * tt + Math.sin(segAng + Math.PI / 2) * off * side;
      ang = segAng + (rnd() - 0.5) * 0.5;
    } else {
      x = 50 + rnd() * (WORLD.w - 100);
      y = map.minY + 46 + rnd() * (WORLD.h - map.minY - 96);
    }
    if (!clear(x, y, medium)) continue;
    if (props.some((q) => Math.abs(q.x - x) < 17 && Math.abs(q.y - y) < 17)) continue;
    props.push({ type, x, y, ang, s: 0.75 + rnd() * 0.65, v: rnd() });
  }
  return props;
}
function propsForQuality(map, q) {
  const all = map.props || [];
  if (q >= 2) return all;
  if (q === 1) return all.filter((_, i) => i % 20 < 11);
  return all.filter((_, i) => i % 10 < 3);
}
function setMap(id) {
  CURMAP = mapById(id);
  OBSTACLES = CURMAP.obstacles; TREES = CURMAP.trees; ZONES = CURMAP.zones;
  ROADS = CURMAP.roads; GROUND_DECOR = CURMAP.decor;
  KIT_SPOTS = CURMAP.kitSpots; CONVOY_ROUTES = CURMAP.convoyRoutes;
  MP_FFA_SPAWNS = CURMAP.ffaSpawns;
  if (!CURMAP.coverSpots) CURMAP.coverSpots = computeCoverSpots(CURMAP);
  COVER_SPOTS = CURMAP.coverSpots;
  if (!CURMAP.props) CURMAP.props = generateProps(CURMAP);
  return CURMAP;
}
/* desert sand: full speed on packed roads, slower off-road */
function onRoad(x, y) {
  for (const road of ROADS) {
    const half = road.w / 2 + 8;
    for (let i = 0; i < road.pts.length - 1; i++) {
      const ax = road.pts[i][0], ay = road.pts[i][1], bx = road.pts[i + 1][0], by = road.pts[i + 1][1];
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
      const t = clamp(((x - ax) * dx + (y - ay) * dy) / len2, 0, 1);
      if (Math.hypot(x - (ax + dx * t), y - (ay + dy * t)) < half) return true;
    }
  }
  return false;
}
/* uphill slows, downhill helps — hills are positions, not free speed */
function slopeFactor(x, y, hull) {
  const ahead = elevationAt(x + Math.cos(hull) * 46, y + Math.sin(hull) * 46);
  const here = elevationAt(x, y);
  return clamp(1 - (ahead - here) * 0.012, 0.82, 1.08);
}
function terrainFactor(x, y) {
  if (CURMAP.sandSlow >= 1) return 1;
  return onRoad(x, y) ? 1 : CURMAP.sandSlow;
}
/* ================================================================
   Tracked-vehicle drive model (shared: player, AI, MP host sim,
   guest prediction). Fixes the "tracks sliding on ice" feel:
   - acceleration / braking / coast curves with weight (no instant
     full speed, no long glide to a stop)
   - lateral grip: sideways velocity is killed in ~0.15s, the hull
     only ever travels where the tracks point
   - turn rate tied to speed: pivot turns are slower, moving turns
     arc, top-speed turns scrub speed; angular acceleration limit
     so the hull settles instead of snapping
   - per-track ground speeds (left/right differ in turns) driving
     tread animation, wheel spin, dust and track marks
   - hull pitch under accel/brake + terrain, roll in turns/slopes
   ================================================================ */
const TANK_COLLIDE_R = 22.5; /* forgiving: < hull length/2, > hull width/2 */
function driveInit(e) {
  if (e._driveInit) return e;
  e._driveInit = true;
  e.speed = e.speed || 0; e.vx = e.vx || 0; e.vy = e.vy || 0;
  e.turnRate = e.turnRate || 0; e.throttle = 0; e.accel = 0;
  e.trackL = 0; e.trackR = 0; e.treadL = e.treadL || 0; e.treadR = e.treadR || 0;
  e.latSlip = 0; e.pitch = e.pitch || 0; e.roll = e.roll || 0;
  e._pitch = e.pitch; e._roll = e.roll; e._spd = Math.abs(e.speed);
  e._tread = (e.treadL + e.treadR) / 2;
  return e;
}
function driveReset(e, x, y, hull) {
  driveInit(e);
  if (x != null) e.x = x;
  if (y != null) e.y = y;
  if (hull != null) { e.hull = hull; e.turret = hull; }
  e.speed = 0; e.vx = 0; e.vy = 0; e.kx = 0; e.ky = 0; e.turnRate = 0; e.throttle = 0;
  e.trackL = 0; e.trackR = 0; e.latSlip = 0; e.pitch = 0; e.roll = 0;
  e._pitch = 0; e._roll = 0; e._spd = 0;
  e._markX = e.x; e._markY = e.y; e._markHull = e.hull;
  e._px = e.x; e._py = e.y; e._hullPrev = e.hull;
  return e;
}
/* opts: throttle -1..1, turn -1..1, boost (terrain/weather/engine
   multiplier), speedScale, turnMode "steer" (player: reverse inverts
   steering) or "hull" (AI: turn = desired hull rotation), or
   joyWant (absolute heading) + joyMag for touch joystick. */
function driveStep(e, def, dt, opts) {
  driveInit(e);
  opts = opts || {};
  dt = clamp(dt, 0, 0.05);
  if (dt <= 0) return e;
  const prevSpeed = e.speed || 0;
  const maxF = Math.max(20, def.speed * (opts.boost || 1) * (opts.speedScale || 1));
  const maxR = maxF * 0.55;
  let throttle = clamp(opts.throttle || 0, -1, 1);
  let turnIn = clamp(opts.turn || 0, -1, 1);
  if (opts.joyWant != null) {
    const diff = angleDiff(e.hull, opts.joyWant);
    turnIn = clamp(diff * 1.9, -1, 1);
    throttle = Math.abs(diff) > 2.35 ? -0.35 * (opts.joyMag || 0)
      : clamp(Math.cos(diff), -0.25, 1) * (opts.joyMag || 0);
  }
  e.throttle = throttle;
  /* --- steering: authority grows from pivot to cruise, eases at top speed --- */
  const speedFrac = clamp(Math.abs(prevSpeed) / Math.max(1, def.speed), 0, 1.25);
  const turnAuthority = (0.58 + 0.52 * Math.min(1, speedFrac * 1.6)) *
    (1 - 0.28 * Math.max(0, speedFrac - 0.72) / 0.53);
  const dirSign = opts.turnMode === "hull" ? 1
    : (throttle < -0.05 || prevSpeed < -10) ? -1 : 1;
  const desiredTurn = turnIn * def.turn * turnAuthority * dirSign;
  const angAccel = def.turn * 3.4;
  e.turnRate += clamp(desiredTurn - e.turnRate, -angAccel * dt, angAccel * dt);
  if (Math.abs(turnIn) < 0.02 && Math.abs(e.turnRate) < 0.025) e.turnRate = 0;
  e.hull += e.turnRate * dt;
  /* --- longitudinal: weighty accel curve, strong brakes, short coast --- */
  const scrub = 1 - Math.min(0.34, Math.abs(e.turnRate) * 0.16 * (0.35 + speedFrac));
  const target = (throttle >= 0 ? throttle * maxF : throttle * maxR) * scrub;
  const dv = target - prevSpeed;
  let rate;
  if (Math.abs(throttle) < 0.03) rate = 150 + def.speed * 0.55;          /* coast: stops in ~0.7s */
  else if (dv * prevSpeed < 0 || Math.abs(target) < Math.abs(prevSpeed))
    rate = 215 + def.speed * 0.8;                                          /* braking / direction change */
  else rate = (95 + def.speed * 0.42) * (1 - 0.45 * Math.min(1, Math.abs(prevSpeed) / maxF));
  e.speed = prevSpeed + clamp(dv, -rate * dt, rate * dt);
  if (Math.abs(throttle) < 0.03 && Math.abs(e.speed) < 3) e.speed = 0;
  e.accel = (e.speed - prevSpeed) / dt;
  /* --- lateral grip: decompose velocity, kill the sideways part fast --- */
  const fx = Math.cos(e.hull), fy = Math.sin(e.hull), rx = -fy, ry = fx;
  let lat = (e.vx || 0) * rx + (e.vy || 0) * ry;
  lat *= Math.exp(-16 * dt);
  if (Math.abs(lat) < 1.5) lat = 0;
  e.latSlip = lat;
  e.vx = fx * e.speed + rx * lat;
  e.vy = fy * e.speed + ry * lat;
  e.x += e.vx * dt;
  e.y += e.vy * dt;
  /* external knockback impulse (HE / mine blast / AP-X / ramming):
     decays fast so it shoves, never ice-slides */
  if (e.kx || e.ky) {
    e.x += e.kx * dt;
    e.y += e.ky * dt;
    const kd = Math.exp(-3.4 * dt);
    e.kx *= kd; e.ky *= kd;
    if (Math.hypot(e.kx, e.ky) < 2) { e.kx = 0; e.ky = 0; }
  }
  /* --- per-track ground speeds: right track slows in a right turn --- */
  const halfTrack = (def.hullW || 34) * 0.5 * (e.scale || 1);
  e.trackL = e.speed + e.turnRate * halfTrack;
  e.trackR = e.speed - e.turnRate * halfTrack;
  e.treadL += e.trackL * dt;
  e.treadR += e.trackR * dt;
  /* --- hull pitch / roll: accel squat, brake dive, turn + terrain --- */
  const slopeAhead = elevationAt(e.x + fx * 34, e.y + fy * 34) - elevationAt(e.x - fx * 34, e.y - fy * 34);
  const slopeSide = elevationAt(e.x + rx * 26, e.y + ry * 26) - elevationAt(e.x - rx * 26, e.y - ry * 26);
  const pitchT = REDUCED_MOTION ? 0 : clamp(e.accel * 0.00042 + slopeAhead * 0.0035, -0.09, 0.09);
  const rollT = REDUCED_MOTION ? 0 : clamp(e.turnRate * e.speed * 0.00016 + slopeSide * 0.0035, -0.085, 0.085);
  const k = 1 - Math.exp(-dt * 7);
  e.pitch += (pitchT - e.pitch) * k;
  e.roll += (rollT - e.roll) * k;
  e._pitch = e.pitch; e._roll = e.roll;
  e._spd = Math.abs(e.speed);
  e._tread = (e.treadL + e.treadR) / 2;
  return e;
}
/* collision resolve + speed scrub: grinding a wall bleeds speed so
   sliding around a corner never launches the tank. Also records the
   true post-collision velocity (next frame's lateral grip input). */
function driveCollide(e, dt, prevX, prevY, radius) {
  collideCircle(e, radius || TANK_COLLIDE_R);
  if (dt > 0) {
    const avx = (e.x - prevX) / dt, avy = (e.y - prevY) / dt;
    const fwd = avx * Math.cos(e.hull) + avy * Math.sin(e.hull);
    if (Math.abs(e.speed) > 42 && Math.abs(fwd) < Math.abs(e.speed) * 0.55)
      e.speed = Math.sign(e.speed) * Math.max(Math.abs(fwd), Math.abs(e.speed) * 0.55);
    e.vx = avx; e.vy = avy;
    e._spd = Math.abs(e.speed);
  }
  return e;
}
/* visual motion state for tanks we only observe (MP guests): derive
   track speeds / tread / pitch / roll from position + hull deltas so
   remote tanks animate with the same matched tread speed. */
function driveObserve(e, dt) {
  driveInit(e);
  if (e._px == null) { e._px = e.x; e._py = e.y; e._hullPrev = e.hull; return e; }
  dt = clamp(dt, 0.001, 0.1);
  const vx = (e.x - e._px) / dt, vy = (e.y - e._py) / dt;
  const fwd = vx * Math.cos(e.hull) + vy * Math.sin(e.hull);
  const turnRate = angleDiff(e._hullPrev, e.hull) / dt;
  e.speed += (fwd - e.speed) * Math.min(1, dt * 10);
  e.turnRate += (clamp(turnRate, -3, 3) - e.turnRate) * Math.min(1, dt * 10);
  e.vx = vx; e.vy = vy;
  const halfTrack = ((e.def && e.def.hullW) || 34) * 0.5 * (e.scale || 1);
  e.trackL = e.speed + e.turnRate * halfTrack;
  e.trackR = e.speed - e.turnRate * halfTrack;
  e.treadL += e.trackL * dt;
  e.treadR += e.trackR * dt;
  const pitchT = REDUCED_MOTION ? 0 : clamp((e._prevObsSpeed == null ? 0 : (e.speed - e._prevObsSpeed) / dt) * 0.00042, -0.09, 0.09);
  const rollT = REDUCED_MOTION ? 0 : clamp(e.turnRate * e.speed * 0.00016, -0.085, 0.085);
  const k = 1 - Math.exp(-dt * 7);
  e.pitch += (pitchT - e.pitch) * k;
  e.roll += (rollT - e.roll) * k;
  e._pitch = e.pitch; e._roll = e.roll; e._spd = Math.abs(e.speed);
  e._tread = (e.treadL + e.treadR) / 2;
  e._prevObsSpeed = e.speed;
  e._px = e.x; e._py = e.y; e._hullPrev = e.hull;
  return e;
}
/* per-map weather: Normandy fog/rain/dust, desert dust/sandstorm */
function rollWeather(current) {
  const options = CURMAP.weatherSet.filter((w) => w !== current);
  return options[Math.floor(Math.random() * options.length)];
}
function weatherBanner(w) {
  if (w === "sandstorm") return "🏜 SANDSTORM! Visibility and radar are crippled — slow down, use cover and watch for ambushes!";
  if (w === "fog") return "🌫 Fog rolling in — visibility and AI detection reduced. Watch the minimap!";
  if (w === "rain") return "🌧 Rain starting — slightly slower driving, shorter spotting range.";
  if (w === "dust") return CURMAP.id === "desert"
    ? "🌪 Dust haze blowing in — shorter spotting range. A sandstorm may follow."
    : "🌪 Dust storm blowing in — grit in the air, shorter spotting range.";
  return CURMAP.id === "desert" ? "☀ Skies clearing over the desert." : "☀ Skies clearing over Normandy.";
}
function weatherLabel(w) {
  return w === "sandstorm" ? "🏜 SANDSTORM — near-zero view"
    : w === "fog" ? "🌫 Fog — short view"
    : w === "rain" ? "🌧 Rain"
    : w === "dust" ? (CURMAP.id === "desert" ? "🌪 Dust haze" : "🌪 Dust storm")
    : "☀ Clear";
}
/* colour shading for sun-lit faces */
const _shadeCache = new Map();
function shade(hex, f) {
  if (!hex || hex[0] !== "#") return hex;
  const key = hex + "|" + f.toFixed(2);
  let v = _shadeCache.get(key);
  if (v) return v;
  const n = parseInt(hex.slice(1), 16);
  const r = clamp(Math.round(((n >> 16) & 255) * f), 0, 255);
  const g = clamp(Math.round(((n >> 8) & 255) * f), 0, 255);
  const b = clamp(Math.round((n & 255) * f), 0, 255);
  v = "rgb(" + r + "," + g + "," + b + ")";
  if (_shadeCache.size > 600) _shadeCache.clear();
  _shadeCache.set(key, v);
  return v;
}
/* ---- stylized-realism material helpers: colour mixing, atmospheric
   haze blending and deterministic procedural noise (no assets) ---- */
const _colCache = new Map();
function parseCol(c) {
  if (typeof c !== "string") return null;
  let v = _colCache.get(c);
  if (v !== undefined) return v;
  v = null;
  if (c[0] === "#" && c.length === 7) {
    const n = parseInt(c.slice(1), 16);
    v = [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  } else if (c[0] === "#" && c.length === 9) {
    const n = parseInt(c.slice(1), 16);
    v = [(n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, (n & 255) / 255];
  } else {
    const m = c.match(/rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?\s*\)/);
    if (m) v = [+m[1], +m[2], +m[3], m[4] == null ? 1 : +m[4]];
  }
  if (_colCache.size > 900) _colCache.clear();
  _colCache.set(c, v);
  return v;
}
const _fogCache = new Map();
/* blend a fill toward the haze colour by camera depth (aerial perspective) */
function fogged(c, depth, fog) {
  if (!fog || depth <= fog.near) return c;
  const rgb = parseCol(c);
  if (!rgb) return c;
  let t = clamp((depth - fog.near) / (fog.far - fog.near), 0, 1);
  t = t * t * (3 - 2 * t) * fog.max;
  if (t < 0.02) return c;
  const key = c + "|" + fog.key + "|" + Math.round(t * 24);
  let v = _fogCache.get(key);
  if (v) return v;
  const r = Math.round(rgb[0] + (fog.r - rgb[0]) * t);
  const g = Math.round(rgb[1] + (fog.g - rgb[1]) * t);
  const b = Math.round(rgb[2] + (fog.b - rgb[2]) * t);
  v = rgb[3] >= 1 ? "rgb(" + r + "," + g + "," + b + ")"
    : "rgba(" + r + "," + g + "," + b + "," + rgb[3] + ")";
  if (_fogCache.size > 1400) _fogCache.clear();
  _fogCache.set(key, v);
  return v;
}
/* sun-lit faces warm up, shade faces cool down (warm/cool fill light) */
const _faceCache = new Map();
function faceTint(hex, f) {
  const key = hex + "|" + f.toFixed(2);
  let v = _faceCache.get(key);
  if (v) return v;
  const rgb = parseCol(hex);
  if (!rgb) return shade(hex, f);
  const warm = clamp((f - 0.92) * 90, -26, 30);   /* + warm sun, - cool sky fill */
  const r = clamp(Math.round(rgb[0] * f + warm), 0, 255);
  const g = clamp(Math.round(rgb[1] * f + warm * 0.45), 0, 255);
  const b = clamp(Math.round(rgb[2] * f - warm * 0.8), 0, 255);
  v = "rgb(" + r + "," + g + "," + b + ")";
  if (_faceCache.size > 600) _faceCache.clear();
  _faceCache.set(key, v);
  return v;
}
/* deterministic 0..1 hash for procedural texture placement (stable per frame) */
function hash2(x, y) {
  let n = Math.imul(Math.round(x * 8) | 0, 374761393) + Math.imul(Math.round(y * 8) | 0, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
const TEAM_COLORS = { red:"#c0392b", blue:"#2471a3" };
const MODES = [
  { id:"classic", name:"Classic Team Deathmatch", tagline:"BGMI-style 30-kill race · vs AI",
    objective:"Knock out enemy tanks with your AI squad. Respawns are unlimited.", victory:"First team to 30 kills wins." },
  { id:"lts", name:"Last Tank Standing", tagline:"Elimination · shrinking battlefield",
    objective:"No respawns. The safe zone shrinks over time — stay inside it and be the last tank alive.", victory:"Last surviving tank wins." },
  { id:"domination", name:"Territory Domination", tagline:"Capture A · B · C",
    objective:"Capture and hold zones A, B and C. Held zones score points and grant perks: A = armour aura, B = ammo resupply, C = full radar.", victory:"First team to 60 territory points wins." },
  { id:"heist", name:"Tank Heist", tagline:"Steal gold, extract alive",
    objective:"Grab gold crates from enemy territory and carry them to your extraction zone. Carriers are slower — intercept enemy carriers to make them drop their loot.", victory:"First team to extract 3 crates wins." },
  { id:"survival", name:"Survival", tagline:"Endless escalating waves",
    objective:"Survive wave after wave of enemy tanks, including elite tanks. Supplies drop between waves. One life only.", victory:"Survive as many waves as you can — beat your best wave." },
  { id:"boss", name:"Boss Battle", tagline:"Landkreuzer 'Maus Prime'",
    objective:"Destroy the experimental super-heavy tank. It has 3 combat phases, summons escorts, and a glowing rear engine weak point — flank it. You have 3 lives.", victory:"Destroy the boss for a big XP reward." },
  { id:"convoy", name:"Convoy Protection", tagline:"Escort the trucks",
    objective:"Escort 3 supply trucks across the map. Ambushes will target the trucks — defend them, repair with R (hold X on controller), switch route with V.", victory:"Get at least one truck to the destination." },
  { id:"base", name:"Base Destruction", tagline:"Raze their command centre",
    objective:"Destroy the enemy command centre while defending your own. Knock out their ammo depot and radar to weaken them; repair your structures with R (hold X).", victory:"Destroy the enemy command centre first." },
];
const modeById = (id) => MODES.find((m) => m.id === id) || MODES[0];
const SKINS = [
  { id:"standard", name:"Standard issue", color:null, dark:null, level:1 },
  { id:"desert", name:"Desert tan", color:"#b39b62", dark:"#8a7443", level:2 },
  { id:"winter", name:"Winter whitewash", color:"#cfd4d2", dark:"#9aa39f", level:3 },
  { id:"night", name:"Night ops", color:"#33383f", dark:"#20242a", level:5 },
  { id:"crimson", name:"Crimson ace", color:"#8e2f28", dark:"#5f1e1a", level:7 },
];
const ACHIEVEMENTS = [
  { id:"first-blood", name:"First Blood", desc:"Knock out your first enemy tank" },
  { id:"ace", name:"Ace", desc:"5 knockouts in one match" },
  { id:"demolition", name:"Demolition Expert", desc:"Destroy 5 buildings, trees or structures in one match" },
  { id:"miner", name:"Mine Layer", desc:"Knock out a tank with a landmine" },
  { id:"rear-gunner", name:"Rear Gunner", desc:"Land 3 rear-armour critical hits in one match" },
  { id:"boss-slayer", name:"Boss Slayer", desc:"Defeat the Landkreuzer 'Maus Prime'" },
  { id:"survivor", name:"Survivor", desc:"Reach wave 5 in Survival" },
  { id:"victor", name:"Victor", desc:"Win any match" },
];
const DAILY_TARGET = 8, DAILY_REWARD = 120;

/* ---------- profile / progression ---------- */
const xpForLevel = (level) => level * 200;
function levelOf(xp) { let level = 1, rest = xp; while (rest >= xpForLevel(level)) { rest -= xpForLevel(level); level++; } return { level, into: rest, need: xpForLevel(level) }; }
function loadProfile() {
  const today = new Date().toISOString().slice(0, 10);
  const fresh = { xp:0, points:0, upgrades:{ weapon:0, armor:0, engine:0 }, skin:"standard",
    achievements:[], totalKills:0, wins:0, bestWave:0, survivalRuns:[], daily:{ date:today, kills:0, done:false } };
  try {
    const raw = store.get("tank-profile-v1");
    if (!raw) return fresh;
    const p = Object.assign({}, fresh, JSON.parse(raw));
    p.upgrades = Object.assign({}, fresh.upgrades, p.upgrades || {});
    if (!p.daily || p.daily.date !== today) p.daily = { date:today, kills:0, done:false };
    if (!Array.isArray(p.achievements)) p.achievements = [];
    if (!Array.isArray(p.survivalRuns)) p.survivalRuns = [];
    return p;
  } catch (e) { return fresh; }
}
let profile = loadProfile();
function saveProfile() { store.set("tank-profile-v1", JSON.stringify(profile)); }
function awardXp(amount) {
  const before = levelOf(profile.xp).level;
  profile.xp += amount;
  const gained = levelOf(profile.xp).level - before;
  if (gained > 0) profile.points += gained;
  saveProfile();
  return gained;
}

/* ---------- geometry helpers ---------- */
function angleDiff(a, b) { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; }
function angleLerp(a, b, t) { return a + angleDiff(a, b) * Math.min(1, t); }
const dist2 = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);
/* destruction state lives in G (per match) — declared below, used via G.* */
/* forgiving collision: the solid core is inset a few units inside the
   visual footprint, so tanks slide around corners instead of snagging
   on building edges. Shells / LOS still use the full visual rect. */
const collisionInset = (o) => Math.min(5, o.w * 0.16, o.h * 0.16);
function rectPushOut(p, r, o, inset) {
  const ins = inset || 0;
  const ox = o.x + ins, oy = o.y + ins;
  const ow = Math.max(4, o.w - ins * 2), oh = Math.max(4, o.h - ins * 2);
  const cx = clamp(p.x, ox, ox + ow), cy = clamp(p.y, oy, oy + oh);
  const dx = p.x - cx, dy = p.y - cy, d2 = dx * dx + dy * dy;
  if (d2 >= r * r) return;
  if (d2 > 0.01) {
    const d = Math.sqrt(d2);
    p.x = cx + (dx / d) * r; p.y = cy + (dy / d) * r;
    return;
  }
  /* centre inside the rect: leave by the nearest face */
  const left = p.x - ox, right = ox + ow - p.x;
  const top = p.y - oy, bottom = oy + oh - p.y;
  const m = Math.min(left, right, top, bottom);
  if (m === left) p.x = ox - r;
  else if (m === right) p.x = ox + ow + r;
  else if (m === top) p.y = oy - r;
  else p.y = oy + oh + r;
}
function collideCircle(p, r) {
  /* several passes so corners / neighbouring objects fully resolve:
     a tank can never end a frame inside or overlapping a solid object */
  for (let pass = 0; pass < 3; pass++) {
    p.x = clamp(p.x, r + 6, WORLD.w - r - 6);
    p.y = clamp(p.y, CURMAP.minY + r, WORLD.h - r - 6);
    for (let oi = 0; oi < OBSTACLES.length; oi++) {
      if (G.destroyedObstacles.has(oi)) continue;
      const o = OBSTACLES[oi];
      if (!SOLID_KINDS.has(o.kind)) continue; /* craters/trenches: drive in */
      rectPushOut(p, r, o, collisionInset(o));
    }
    for (const st of G.structures) {
      if (st.hp <= 0) continue;
      rectPushOut(p, r, st, Math.min(4, st.w * 0.14, st.h * 0.14));
    }
    for (let ti = 0; ti < TREES.length; ti++) {
      if (G.destroyedTrees.has(ti)) continue;
      const t = TREES[ti], dx = p.x - t.x, dy = p.y - t.y;
      const min = r + Math.max(5.5, t.r * 0.26), d2 = dx * dx + dy * dy;
      if (d2 < min * min) {
        if (d2 > 0.01) { const d = Math.sqrt(d2); p.x = t.x + (dx / d) * min; p.y = t.y + (dy / d) * min; }
        else p.x = t.x + min;
      }
    }
  }
}
function pointBlocked(x, y, r) {
  if (x < r + 6 || x > WORLD.w - r - 6 || y < CURMAP.minY + r || y > WORLD.h - r - 6) return true;
  for (let oi = 0; oi < OBSTACLES.length; oi++) {
    if (G.destroyedObstacles.has(oi)) continue;
    const o = OBSTACLES[oi];
    if (!SOLID_KINDS.has(o.kind)) continue;
    const ins = collisionInset(o);
    if (x > o.x + ins - r && x < o.x + o.w - ins + r && y > o.y + ins - r && y < o.y + o.h - ins + r) return true;
  }
  for (const st of G.structures) {
    const ins = Math.min(4, st.w * 0.14, st.h * 0.14);
    if (st.hp > 0 && x > st.x + ins - r && x < st.x + st.w - ins + r && y > st.y + ins - r && y < st.y + st.h - ins + r) return true;
  }
  for (let ti = 0; ti < TREES.length; ti++) {
    if (G.destroyedTrees.has(ti)) continue;
    const t = TREES[ti];
    if (Math.hypot(x - t.x, y - t.y) < r + Math.max(5.5, t.r * 0.26)) return true;
  }
  return false;
}
/* guaranteed-clear spawn: spiral out from the wanted spot until free */
function clearSpawn(x, y, r) {
  r = r || 30;
  const bad = (px, py) => pointBlocked(px, py, r) || craterDist(px, py) < CRATER.r + 55;
  if (!bad(x, y)) return { x, y };
  for (let ring = 44; ring <= 560; ring += 36) {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2 + ring * 0.01;
      const nx = x + Math.cos(a) * ring, ny = y + Math.sin(a) * ring;
      if (!bad(nx, ny)) return { x: nx, y: ny };
    }
  }
  return { x: clamp(x, 80, WORLD.w - 80), y: clamp(y, CURMAP.coverMinY, WORLD.h - 80) };
}
function shellBlocked(x, y, z) {
  if (x < 0 || y < 0 || x > WORLD.w || y > WORLD.h) return true;
  const sz = z == null ? 27 : z;
  for (let oi = 0; oi < OBSTACLES.length; oi++) {
    if (G.destroyedObstacles.has(oi)) continue;
    const o = OBSTACLES[oi];
    if (!SOLID_KINDS.has(o.kind)) continue; /* shells fly over craters/trenches */
    if ((OBSTACLE_HEIGHT[o.kind] || 30) <= sz - elevationAt(o.x + o.w / 2, o.y + o.h / 2)) continue;
    if (x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h) return true;
  }
  for (const st of G.structures) {
    if (st.hp > 0 && x >= st.x && x <= st.x + st.w && y >= st.y && y <= st.y + st.h) return true;
  }
  return false;
}
function segHitsRect(x1, y1, x2, y2, o) {
  /* slab test; true if the segment passes through the rect interior */
  const dx = x2 - x1, dy = y2 - y1;
  let t0 = 0, t1 = 1;
  if (Math.abs(dx) < 1e-9) { if (x1 < o.x || x1 > o.x + o.w) return false; }
  else {
    let ta = (o.x - x1) / dx, tb = (o.x + o.w - x1) / dx;
    if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; }
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  if (Math.abs(dy) < 1e-9) { if (y1 < o.y || y1 > o.y + o.h) return false; }
  else {
    let ta = (o.y - y1) / dy, tb = (o.y + o.h - y1) / dy;
    if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; }
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return t1 > 0.001 && t0 < 0.999;
}
/* segment vs rect: returns [t0,t1] overlap or null */
function segRectT(x1, y1, x2, y2, o) {
  const dx = x2 - x1, dy = y2 - y1;
  let t0 = 0, t1 = 1;
  if (Math.abs(dx) < 1e-9) { if (x1 < o.x || x1 > o.x + o.w) return null; }
  else {
    let ta = (o.x - x1) / dx, tb = (o.x + o.w - x1) / dx;
    if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; }
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
    if (t0 > t1) return null;
  }
  if (Math.abs(dy) < 1e-9) { if (y1 < o.y || y1 > o.y + o.h) return null; }
  else {
    let ta = (o.y - y1) / dy, tb = (o.y + o.h - y1) / dy;
    if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; }
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}
/* terrain elevation: hills/dunes/embankments raise you, pits lower you.
   Gameplay is real: sightlines, shell flight, hull-down, speed, rendering. */
function elevationAt(x, y) {
  let e = 0;
  for (let oi = 0; oi < OBSTACLES.length; oi++) {
    const o = OBSTACLES[oi];
    const h = OBSTACLE_HEIGHT[o.kind];
    if (h == null || (o.kind !== "hill" && o.kind !== "dune" && o.kind !== "embankment" &&
        o.kind !== "crater" && o.kind !== "trench")) continue;
    if (x < o.x - 30 || x > o.x + o.w + 30 || y < o.y - 30 || y > o.y + o.h + 30) continue;
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
    const nx = (x - cx) / (o.w / 2 + 26), ny = (y - cy) / (o.h / 2 + 26);
    const q = nx * nx + ny * ny;
    if (q >= 1) continue;
    const fall = Math.cos(Math.sqrt(q) * Math.PI * 0.5);
    const v = h * fall * fall;
    if (h > 0) e = Math.max(e, v); else e = Math.min(e, v);
  }
  return e + craterDelta(x, y);
}
const eyeZ = (x, y) => elevationAt(x, y) + 27;
/* hull-down: low cover or a crest between shooter and target hides the hull,
   so a hit that lands does reduced damage (turret still exposed). */
function hullDownFactor(tx, ty, fromX, fromY) {
  if (fromX == null) return 1;
  const d = dist2(tx, ty, fromX, fromY);
  if (d < 90) return 1; /* point-blank: no hull-down benefit */
  for (let oi = 0; oi < OBSTACLES.length; oi++) {
    if (G.destroyedObstacles.has(oi)) continue;
    const o = OBSTACLES[oi];
    if (!LOW_COVER.has(o.kind) && o.kind !== "hedge" && o.kind !== "wreck") continue;
    const t = segRectT(fromX, fromY, tx, ty, o);
    if (t && t[1] > 0.45 && t[0] < 0.97) return 0.55;
  }
  /* crest: ground between rises well above the target */
  const te = elevationAt(tx, ty);
  for (const f of [0.72, 0.84, 0.93]) {
    if (elevationAt(fromX + (tx - fromX) * f, fromY + (ty - fromY) * f) > te + 9) return 0.6;
  }
  if (te < -2.5) return 0.7; /* dug into a trench / crater */
  return 1;
}
function lineOfSight(x1, y1, x2, y2, solid) {
  /* trim both ends by a tank radius so hugging cover doesn't blind you.
     Height-aware: elevated eyes see over low cover and hedges; a tank
     in a pit behind a crest is genuinely out of sight. */
  const d = dist2(x1, y1, x2, y2);
  if (d < 70) return true;
  const ux = (x2 - x1) / d, uy = (y2 - y1) / d, trim = 34;
  const ax = x1 + ux * trim, ay = y1 + uy * trim;
  const bx = x2 - ux * trim, by = y2 - uy * trim;
  const z1 = eyeZ(x1, y1), z2 = elevationAt(x2, y2) + 21;
  const lineH = (t) => z1 + (z2 - z1) * t;
  for (let oi = 0; oi < OBSTACLES.length; oi++) {
    if (G.destroyedObstacles.has(oi)) continue;
    const o = OBSTACLES[oi];
    if (!SOLID_KINDS.has(o.kind)) continue;
    const h = OBSTACLE_HEIGHT[o.kind] || 30;
    if (h < 26) continue; /* low cover hides hulls, not turrets */
    const t = segRectT(ax, ay, bx, by, o);
    if (t && h + elevationAt(o.x + o.w / 2, o.y + o.h / 2) > lineH((t[0] + t[1]) / 2)) return false;
  }
  /* smoke clouds block sightlines through (and out of) the cloud */
  if (typeof G !== "undefined" && G.smokes) {
    const nowS = performance.now();
    for (const sm of G.smokes) {
      if (sm.until <= nowS) continue;
      const rr = smokeRadius(sm, nowS) * 0.94;
      const vx = bx - ax, vy = by - ay, len2 = vx * vx + vy * vy || 1;
      const tt = clamp(((sm.x - ax) * vx + (sm.y - ay) * vy) / len2, 0, 1);
      if (Math.hypot(sm.x - (ax + vx * tt), sm.y - (ay + vy * tt)) < rr) return false;
    }
  }
  /* crest masking: a hill between two low tanks blocks the shot */
  if (d > 260) {
    for (const f of [0.3, 0.45, 0.6, 0.75]) {
      if (elevationAt(x1 + (x2 - x1) * f, y1 + (y2 - y1) * f) + 4 > lineH(f)) return false;
    }
  }
  for (const st of G.structures) {
    if (st.hp > 0 && segHitsRect(ax, ay, bx, by, st)) return false;
  }
  /* tree canopies block sight unless you are well above them */
  for (let ti = 0; ti < TREES.length; ti++) {
    if (G.destroyedTrees.has(ti)) continue;
    const t = TREES[ti];
    const vx = bx - ax, vy = by - ay;
    const len2 = vx * vx + vy * vy || 1;
    const tt = clamp(((t.x - ax) * vx + (t.y - ay) * vy) / len2, 0, 1);
    const px = ax + vx * tt, py = ay + vy * tt;
    if (Math.hypot(t.x - px, t.y - py) < t.r * 0.72 && lineH(tt) < 52) return false;
  }
  return true;
}
/* --- hiding: still + in/beside cover = hidden from AI + aim assist --- */
function coverAt(x, y) {
  if (craterDist(x, y) < CRATER.r + 8) return null; /* the death pit hides nobody */
  /* a pit you are inside beats a wall you are merely near */
  for (let pass = 0; pass < 2; pass++) {
    for (let oi = 0; oi < OBSTACLES.length; oi++) {
      if (G.destroyedObstacles.has(oi)) continue;
      const o = OBSTACLES[oi];
      if (!COVER_KINDS.has(o.kind)) continue;
      const pit = o.kind === "crater" || o.kind === "trench" || o.kind === "dune" || o.kind === "hill" || o.kind === "embankment";
      if ((pass === 0) !== pit) continue;
      const pad = pit ? 8 : 48;
      if (x >= o.x - pad && x <= o.x + o.w + pad && y >= o.y - pad && y <= o.y + o.h + pad) return o.kind;
    }
  }
  for (let ti = 0; ti < TREES.length; ti++) {
    if (G.destroyedTrees.has(ti)) continue;
    const t = TREES[ti];
    if (Math.hypot(x - t.x, y - t.y) < t.r + 30) return "trees";
  }
  return null;
}
function updateHidden(ent, speed, now) {
  if (!ent) return false;
  const still = Math.abs(speed || 0) < 30;
  ent.hidden = !!(ent.hp > 0 && !ent.dead &&
    ((still && now - (ent.lastFiredAt || 0) > 2500 && coverAt(ent.x, ent.y)) ||
     (typeof inSmoke === "function" && inSmoke(ent.x, ent.y) && now - (ent.lastFiredAt || 0) > 1200)));
  return ent.hidden;
}
function computeCoverSpots(map) {
  const spots = [];
  for (const o of map.obstacles) {
    if (!COVER_KINDS.has(o.kind)) continue;
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
    if (o.kind === "crater" || o.kind === "trench" || o.kind === "dune" || o.kind === "hill" || o.kind === "embankment") spots.push({ x: cx, y: cy });
    else if (o.kind === "hedge" && o.w < 60 && o.h > 60) continue; /* pocket arms */
    else {
      /* sit beside the cover on whichever side has the most clearance */
      const cands = [
        { x: cx, y: o.y + o.h + 44 }, { x: cx, y: o.y - 44 },
        { x: o.x - 44, y: cy }, { x: o.x + o.w + 44, y: cy },
      ];
      let best = cands[0], bestScore = -1;
      for (const c of cands) {
        let score = 999;
        for (const q of map.obstacles) {
          if (!SOLID_KINDS.has(q.kind)) continue;
          const dx = Math.max(q.x - c.x, 0, c.x - (q.x + q.w));
          const dy = Math.max(q.y - c.y, 0, c.y - (q.y + q.h));
          score = Math.min(score, Math.hypot(dx, dy));
        }
        if (c.x < 70 || c.x > WORLD.w - 70 || c.y < map.coverMinY || c.y > WORLD.h - 70) score = -1;
        if (score > bestScore) { bestScore = score; best = c; }
      }
      spots.push(best);
    }
  }
  /* pocket interiors */
  for (const p of map.pocketSpots) spots.push({ x: p[0], y: p[1] });
  return spots.filter((sp) => craterDist(sp.x, sp.y) > CRATER.r + 55);
}
function nearestCoverSpot(x, y, maxD) {
  let best = null, bestD = maxD || 760;
  for (const sp of COVER_SPOTS) {
    const d = dist2(x, y, sp.x, sp.y);
    if (d < bestD && !pointBlocked(sp.x, sp.y, 22) && craterDist(sp.x, sp.y) > CRATER.r + 55) { bestD = d; best = sp; }
  }
  return best;
}

/* ================================================================
   Tactical layer: tank-tank separation, route following, shared
   AI combat positioning (solo + multiplayer AI use the same brain)
   ================================================================ */
const tankRadius = (e) => e.boss ? 68 : 25;
const tankAlive = (e) => e && !e.dead && e.hp > 0;
/* Positional separation with sliding: only the normal (overlap) axis is
   corrected, tangential motion is untouched, so tanks scrape past each
   other, turning stays responsive and reversing away always works.
   Both tanks move (bosses are heavy), then obstacle collision re-runs
   so separation can never shove a tank into a building. */
function separateTanks(list) {
  const alive = list.filter(tankAlive);
  let maxOverlap = 0;
  for (let iter = 0; iter < 4; iter++) {
    let moved = false;
    for (let i = 0; i < alive.length; i++) {
      for (let j = i + 1; j < alive.length; j++) {
        const a = alive[i], b = alive[j];
        let dx = b.x - a.x, dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        const min = tankRadius(a) + tankRadius(b);
        if (d >= min) continue;
        if (d < 0.01) { const ang = (i * 2.4 + j * 1.7) % 6.283; dx = Math.cos(ang); dy = Math.sin(ang); d = 1; }
        const overlap = min - d;
        if (iter === 0) maxOverlap = Math.max(maxOverlap, overlap);
        const ux = dx / d, uy = dy / d;
        const ma = a.boss ? 0.18 : a.immovable ? 0 : 1;
        const mb = b.boss ? 0.18 : b.immovable ? 0 : 1;
        const tot = ma + mb || 1;
        a.x -= ux * overlap * (ma / tot); a.y -= uy * overlap * (ma / tot);
        b.x += ux * overlap * (mb / tot); b.y += uy * overlap * (mb / tot);
        moved = true;
        /* ramming credit: whoever drives into the other owns a crater push */
        if (iter === 0) {
          const nowP = performance.now();
          const aInto = (a.vx || 0) * ux + (a.vy || 0) * uy + (a.kx || 0) * ux + (a.ky || 0) * uy;
          const bInto = -((b.vx || 0) * ux + (b.vy || 0) * uy + (b.kx || 0) * ux + (b.ky || 0) * uy);
          if (aInto > 24 && aInto >= bInto) { b.lastPushBy = a.id || "player"; b.lastPushAt = nowP; }
          else if (bInto > 24) { a.lastPushBy = b.id || "player"; a.lastPushAt = nowP; }
        }
        /* kill only the closing speed; reversing / sliding stays free */
        for (const [e, sgn] of [[a, 1], [b, -1]]) {
          if (e.speed > 0) {
            const closing = Math.cos(e.hull) * ux * sgn + Math.sin(e.hull) * uy * sgn;
            if (closing > 0.25) e.speed *= 1 - 0.55 * closing;
          }
        }
      }
    }
    for (const e of alive) if (!e.immovable) collideCircle(e, e.boss ? 60 : TANK_COLLIDE_R);
    if (!moved) break;
  }
  return maxOverlap;
}
/* route following: personalities pick a lane, waypoints keep them on it
   until the objective / a close target takes over. Cross-links are the
   shared waypoints, so switching lanes mid-map is always possible. */
function routeForPersonality(bot) {
  const routes = CURMAP.routes || [];
  if (!routes.length) return null;
  const want = bot.personality === "tactical" || bot.personality === "recon" ? "flank"
    : bot.personality === "aggressive" ? "fortified"
    : bot.personality === "sniper" ? "open" : "fortified";
  return routes.find((r) => r.role === want) || routes[bot.seed > 5 ? 0 : routes.length - 1];
}
function routeGoal(bot, goal) {
  const route = routeForPersonality(bot);
  if (!route) return goal;
  const pts = route.pts;
  const key = route.id + ":" + Math.round(goal.x / 300) + "," + Math.round(goal.y / 300);
  if (bot._routeKey !== key) {
    bot._routeKey = key;
    let best = 0, bestD = Infinity;
    pts.forEach((pt, i) => { const d = dist2(bot.x, bot.y, pt[0], pt[1]); if (d < bestD) { bestD = d; best = i; } });
    const endD = dist2(goal.x, goal.y, pts[pts.length - 1][0], pts[pts.length - 1][1]);
    const startD = dist2(goal.x, goal.y, pts[0][0], pts[0][1]);
    bot._routeDir = endD <= startD ? 1 : -1;
    bot._routeIdx = best;
  }
  let idx = clamp(bot._routeIdx, 0, pts.length - 1);
  /* skip waypoints already passed / behind us */
  for (let guard = 0; guard < pts.length; guard++) {
    const pt = pts[idx];
    const next = pts[idx + bot._routeDir];
    if (dist2(bot.x, bot.y, pt[0], pt[1]) < 95 && next) idx += bot._routeDir;
    else break;
  }
  bot._routeIdx = idx;
  const pt = pts[idx];
  if (dist2(bot.x, bot.y, goal.x, goal.y) < 300) return goal;
  if (dist2(pt[0], pt[1], goal.x, goal.y) < 180) return goal;
  return { x: pt[0], y: pt[1] };
}
const fightDistance = (bot) => bot.boss ? 360
  : bot.personality === "sniper" ? 560
  : bot.personality === "defensive" ? 470
  : bot.personality === "tactical" ? 430
  : bot.personality === "recon" ? 400
  : bot.personality === "aggressive" ? 340 : 420;
/* Shared combat positioning. Returns {x,y,reverse}:
   - too close: back off (reversing, gun still on target) toward cover
   - defensive/sniper in cover or on a hill: hold the position and shoot
   - aggressive reloading in cover: pause, then push
   - tactical: approach on a flank offset instead of head-on
   - otherwise advance to preferred range, strafing between cover */
function aiCombatGoal(bot, target, targetD, goal, dt, allies) {
  const fightDist = fightDistance(bot);
  let moveGoal = goal, reverse = false;
  const hasLos = target && lineOfSight(bot.x, bot.y, target.x, target.y, false);
  if (target && target.kind !== "structure") {
    const inCover = !!coverAt(bot.x, bot.y) || elevationAt(bot.x, bot.y) > 9;
    const flanked = Math.abs(angleDiff(bot.hull, Math.atan2(target.y - bot.y, target.x - bot.x))) > 2.0;
    if (targetD < fightDist * 0.82 && !bot.boss) {
      const away = Math.atan2(bot.y - target.y, bot.x - target.x);
      const back = { x: bot.x + Math.cos(away) * 260, y: bot.y + Math.sin(away) * 260 };
      const spot = nearestCoverSpot(back.x, back.y, 300);
      moveGoal = spot && dist2(spot.x, spot.y, target.x, target.y) > targetD ? spot : back;
      reverse = true;
    } else if ((bot.personality === "defensive" || bot.personality === "sniper") &&
        inCover && hasLos && targetD < fightDist * 1.4 && !(flanked && targetD < 320)) {
      moveGoal = { x: bot.x, y: bot.y }; /* hold the hull-down position */
    } else if (bot.personality === "aggressive" && inCover && hasLos &&
        bot.reload > 1.1 && targetD > fightDist * 0.9 && targetD < fightDist * 1.5) {
      moveGoal = { x: bot.x, y: bot.y }; /* cover stop while reloading */
    } else if (targetD < fightDist * 1.22 && hasLos) {
      const strafeA = Math.atan2(target.y - bot.y, target.x - bot.x) + Math.PI / 2 * bot.strafe;
      moveGoal = { x: bot.x + Math.cos(strafeA) * 150, y: bot.y + Math.sin(strafeA) * 150 };
      if (Math.random() < dt * 0.22) bot.strafe *= -1;
    } else if (bot.personality === "tactical" || bot.personality === "recon") {
      /* flank approach: offset perpendicular, then turn in */
      const a = Math.atan2(target.y - bot.y, target.x - bot.x) + bot.strafe * 0.85;
      moveGoal = { x: target.x - Math.cos(a) * fightDist * 0.95, y: target.y - Math.sin(a) * fightDist * 0.95 };
      if (dist2(bot.x, bot.y, moveGoal.x, moveGoal.y) > 520) moveGoal = routeGoal(bot, moveGoal);
    } else {
      moveGoal = { x: target.x, y: target.y };
      if (targetD > 560) moveGoal = routeGoal(bot, moveGoal);
    }
    if (G.mode === "heist" && bot.carrying) { moveGoal = goal; reverse = false; }
    if (G.mode === "domination" && dist2(bot.x, bot.y, goal.x, goal.y) > 150 && targetD > fightDist) {
      moveGoal = routeGoal(bot, goal); reverse = false;
    }
  } else if (dist2(bot.x, bot.y, goal.x, goal.y) > 520 && !bot.boss) {
    moveGoal = routeGoal(bot, goal);
  }
  /* don't cluster: keep spacing from allies */
  if (allies) {
    for (const other of allies) {
      if (other === bot || !tankAlive(other)) continue;
      const d = dist2(bot.x, bot.y, other.x, other.y);
      if (d > 1 && d < 105) {
        moveGoal = { x: moveGoal.x + (bot.x - other.x) / d * 90, y: moveGoal.y + (bot.y - other.y) / d * 90 };
      }
    }
  }
  moveGoal.reverse = reverse;
  if (!bot.boss || craterDist(bot.x, bot.y) > CRATER.r + 90)
    moveGoal = craterAvoidGoal(bot, moveGoal);
  moveGoal.reverse = reverse;
  return moveGoal;
}
