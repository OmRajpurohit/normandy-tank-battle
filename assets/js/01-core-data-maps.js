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
const NORMANDY_OBSTACLES = [
  { x:0, y:292, w:410, h:18, kind:"wall" }, { x:750, y:292, w:540, h:18, kind:"wall" }, { x:1630, y:292, w:770, h:18, kind:"wall" },
  { x:920, y:372, w:66, h:46, kind:"bunker" }, { x:1720, y:366, w:66, h:46, kind:"bunker" },
  { x:110, y:570, w:280, h:24, kind:"hedge" }, { x:860, y:570, w:230, h:24, kind:"hedge" }, { x:1620, y:550, w:280, h:24, kind:"hedge" },
  { x:110, y:1020, w:250, h:24, kind:"hedge" }, { x:760, y:1020, w:200, h:24, kind:"hedge" }, { x:1620, y:1030, w:270, h:24, kind:"hedge" },
  { x:760, y:1280, w:280, h:24, kind:"hedge" }, { x:1500, y:1350, w:250, h:24, kind:"hedge" },
  { x:980, y:668, w:98, h:68, kind:"house" }, { x:1310, y:630, w:92, h:66, kind:"house" },
  { x:1000, y:920, w:94, h:66, kind:"house" }, { x:1310, y:930, w:104, h:70, kind:"house" },
  { x:290, y:1180, w:96, h:64, kind:"house" }, { x:1820, y:720, w:92, h:62, kind:"house" },
  /* --- hiding spots / cover (along lane edges, lanes stay wide) --- */
  /* hedgerow pockets: U-shaped bocage alcoves, open on one side */
  { x:150, y:720, w:150, h:22, kind:"hedge" }, { x:150, y:720, w:22, h:112, kind:"hedge" }, { x:278, y:720, w:22, h:112, kind:"hedge" },
  { x:1980, y:545, w:150, h:22, kind:"hedge" }, { x:1980, y:545, w:22, h:112, kind:"hedge" }, { x:2108, y:545, w:22, h:112, kind:"hedge" },
  { x:420, y:1250, w:22, h:112, kind:"hedge" }, { x:548, y:1250, w:22, h:112, kind:"hedge" }, { x:420, y:1340, w:150, h:22, kind:"hedge" },
  { x:2140, y:1290, w:22, h:112, kind:"hedge" }, { x:2268, y:1290, w:22, h:112, kind:"hedge" }, { x:2140, y:1380, w:150, h:22, kind:"hedge" },
  /* sandbag walls */
  { x:640, y:760, w:112, h:20, kind:"sandbag" }, { x:1480, y:790, w:112, h:20, kind:"sandbag" },
  { x:1150, y:470, w:120, h:20, kind:"sandbag" }, { x:1020, y:1140, w:120, h:20, kind:"sandbag" },
  { x:1560, y:1120, w:112, h:20, kind:"sandbag" }, { x:640, y:1120, w:112, h:20, kind:"sandbag" },
  /* stone walls */
  { x:480, y:845, w:20, h:100, kind:"stonewall" }, { x:1880, y:860, w:20, h:130, kind:"stonewall" },
  { x:1284, y:455, w:120, h:20, kind:"stonewall" }, { x:1080, y:1380, w:140, h:20, kind:"stonewall" },
  /* ruined building corners */
  { x:700, y:900, w:86, h:64, kind:"ruin" }, { x:1600, y:620, w:86, h:64, kind:"ruin" },
  { x:240, y:860, w:80, h:60, kind:"ruin" }, { x:2140, y:1160, w:84, h:62, kind:"ruin" },
  /* haystacks */
  { x:470, y:730, w:56, h:56, kind:"haystack" }, { x:1600, y:900, w:56, h:56, kind:"haystack" },
  { x:880, y:1150, w:56, h:56, kind:"haystack" }, { x:1450, y:1240, w:56, h:56, kind:"haystack" },
  { x:210, y:430, w:56, h:56, kind:"haystack" }, { x:1976, y:398, w:56, h:56, kind:"haystack" },
  /* wrecked tank hulls */
  { x:620, y:560, w:84, h:44, kind:"wreck" }, { x:1480, y:940, w:84, h:44, kind:"wreck" },
  { x:700, y:820, w:84, h:44, kind:"wreck" }, { x:1876, y:620, w:84, h:44, kind:"wreck" },
  /* crater pits + trench lines: drive IN to hide (not solid) */
  { x:780, y:450, w:100, h:72, kind:"crater" }, { x:1470, y:585, w:100, h:74, kind:"crater" },
  { x:560, y:1180, w:104, h:74, kind:"crater" }, { x:1960, y:860, w:104, h:74, kind:"crater" },
  { x:1120, y:760, w:100, h:70, kind:"crater" },
  { x:420, y:960, w:170, h:34, kind:"trench" }, { x:1580, y:850, w:160, h:34, kind:"trench" },
  { x:980, y:1420, w:180, h:34, kind:"trench" }, { x:1020, y:415, w:150, h:34, kind:"trench" },
  /* --- tactical layer: elevated hills (drive up, hull-down crest), embankments,
     concrete barriers, anti-tank hedgehogs / dragon's teeth. Three routes:
     north beach long-range lane, fortified village centre, south bocage flank,
     cross-linked at x~650 / 1250 / 1850. Every blocker leaves a flank gap. --- */
  { x:620, y:430, w:260, h:170, kind:"hill" }, { x:1520, y:1010, w:260, h:170, kind:"hill" },
  { x:1080, y:560, w:240, h:140, kind:"hill" },
  { x:880, y:760, w:150, h:26, kind:"embankment" }, { x:1360, y:880, w:150, h:26, kind:"embankment" },
  { x:760, y:1080, w:26, h:140, kind:"embankment" }, { x:1620, y:740, w:26, h:140, kind:"embankment" },
  { x:700, y:820, w:120, h:18, kind:"barrier" }, { x:1580, y:820, w:120, h:18, kind:"barrier" },
  { x:1150, y:1010, w:18, h:120, kind:"barrier" }, { x:1150, y:500, w:120, h:18, kind:"barrier" },
  { x:900, y:600, w:34, h:34, kind:"hedgehog" }, { x:1500, y:700, w:34, h:34, kind:"hedgehog" },
  { x:600, y:950, w:34, h:34, kind:"hedgehog" }, { x:1800, y:950, w:34, h:34, kind:"hedgehog" },
  { x:1050, y:1250, w:34, h:34, kind:"hedgehog" }, { x:1450, y:450, w:34, h:34, kind:"hedgehog" },
  { x:420, y:660, w:90, h:24, kind:"teeth" }, { x:1900, y:1240, w:90, h:24, kind:"teeth" },
  { x:2050, y:760, w:24, h:90, kind:"teeth" }, { x:300, y:1080, w:24, h:90, kind:"teeth" },
];
/* solid = tanks cannot enter; crater/trench are enterable hiding pits */
const SOLID_KINDS = new Set(["wall", "bunker", "house", "hedge", "sandbag", "stonewall", "ruin", "haystack", "wreck",
  "sandstone", "rock", "tower", "fueltank", "pipeline", "warehouse", "barrier", "hedgehog", "teeth"]);
const COVER_KINDS = new Set(["hedge", "sandbag", "stonewall", "ruin", "haystack", "wreck", "crater", "trench",
  "rock", "tower", "pipeline", "dune", "hill", "embankment", "barrier", "hedgehog", "teeth"]);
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
  for (let i = 0; i < 42; i++) {
    const x = 60 + rnd() * (WORLD.w - 120), y = 360 + rnd() * (WORLD.h - 440);
    if (NORMANDY_OBSTACLES.some((o) => x > o.x - 40 && x < o.x + o.w + 40 && y > o.y - 40 && y < o.y + o.h + 40)) continue;
    if (Math.abs(x - 1200) < 300 && Math.abs(y - 820) < 270) continue;
    if (Math.hypot(x - 520, y - 470) < 230) continue;
    if (Math.hypot(x - 1900, y - 1120) < 230) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.y - y) < 150)) continue;
    trees.push({ x, y, r: 16 + rnd() * 14 });
  }
  /* deliberate tree-cluster hiding groves */
  const groves = [[980,520],[1018,556],[946,562],[1420,1080],[1458,1114],[1386,1120],
    [240,1320],[278,1352],[2180,760],[2144,798],[560,640],[596,672],[1760,1240],[1796,1272]];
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
  { id:"B", name:"Village", x:1195, y:825, r:130 },
  { id:"C", name:"Crossroads", x:1850, y:1180, r:115 },
];
const NORMANDY_ROADS = [
  { pts:[[580,250],[580,470],[820,700],[1195,825],[1560,1010],[1850,1180],[2200,1400]], w:52 },
  { pts:[[1460,250],[1460,480],[1330,700],[1195,825]], w:44 },
  { pts:[[120,1450],[700,1330],[1195,1100],[1850,1180],[2330,1120]], w:44 },
  { pts:[[260,330],[900,345],[1700,340],[2330,360]], w:40 },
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
  { x:250, y:640, w:100, h:72, kind:"sandstone" }, { x:480, y:630, w:104, h:74, kind:"sandstone" },
  { x:270, y:850, w:96, h:70, kind:"sandstone" }, { x:490, y:860, w:100, h:72, kind:"sandstone" },
  { x:640, y:700, w:92, h:68, kind:"sandstone" }, { x:640, y:880, w:86, h:64, kind:"ruin" },
  { x:590, y:600, w:54, h:54, kind:"tower" },
  { x:430, y:960, w:66, h:46, kind:"bunker" },
  { x:740, y:700, w:20, h:70, kind:"sandbag" }, { x:740, y:870, w:20, h:70, kind:"sandbag" },
  { x:170, y:700, w:20, h:70, kind:"sandbag" }, { x:170, y:870, w:20, h:70, kind:"sandbag" },
  { x:390, y:730, w:18, h:60, kind:"sandbag" },
  { x:760, y:900, w:84, h:44, kind:"wreck" },
  { x:300, y:1020, w:100, h:72, kind:"crater" }, { x:520, y:1000, w:170, h:34, kind:"trench" },
  { x:560, y:400, w:84, h:62, kind:"ruin" }, { x:660, y:260, w:90, h:64, kind:"rock" },
  { x:760, y:560, w:160, h:34, kind:"trench" },
  /* --- Zone B: Military Base (north-east) --- */
  { x:1720, y:220, w:240, h:18, kind:"wall" }, { x:2080, y:220, w:210, h:18, kind:"wall" },
  { x:1720, y:622, w:200, h:18, kind:"wall" }, { x:2060, y:622, w:230, h:18, kind:"wall" },
  { x:1720, y:220, w:18, h:150, kind:"wall" }, { x:1720, y:500, w:18, h:140, kind:"wall" },
  { x:2272, y:220, w:18, h:420, kind:"wall" },
  { x:1770, y:242, w:54, h:54, kind:"tower" }, { x:2180, y:250, w:54, h:54, kind:"tower" },
  { x:1880, y:260, w:110, h:70, kind:"sandstone" },
  { x:2100, y:330, w:120, h:76, kind:"warehouse" },
  { x:2180, y:540, w:66, h:46, kind:"bunker" },
  { x:2200, y:450, w:64, h:64, kind:"fueltank" },
  { x:2020, y:270, w:110, h:20, kind:"stonewall" },
  { x:1850, y:580, w:110, h:20, kind:"sandbag" },
  { x:1600, y:430, w:34, h:170, kind:"trench" }, { x:1580, y:620, w:100, h:72, kind:"crater" },
  { x:1640, y:290, w:76, h:40, kind:"wreck" }, { x:1500, y:500, w:100, h:20, kind:"sandbag" },
  /* --- Zone C: Rocky Canyon (north-centre, winding S) --- */
  { x:800, y:110, w:300, h:80, kind:"rock" }, { x:1250, y:100, w:300, h:84, kind:"rock" },
  { x:900, y:300, w:260, h:76, kind:"rock" }, { x:1330, y:290, w:220, h:80, kind:"rock" },
  { x:780, y:470, w:240, h:72, kind:"rock" }, { x:1180, y:480, w:300, h:76, kind:"rock" },
  { x:760, y:200, w:70, h:180, kind:"rock" }, { x:1560, y:180, w:76, h:200, kind:"rock" },
  { x:1000, y:196, w:110, h:50, kind:"rock", ledge:true },
  { x:1400, y:390, w:110, h:50, kind:"rock", ledge:true },
  { x:1040, y:250, w:90, h:18, kind:"sandbag" },
  { x:980, y:410, w:84, h:44, kind:"wreck" },
  { x:1240, y:400, w:160, h:34, kind:"trench" },
  { x:860, y:560, w:100, h:70, kind:"crater" },
  /* --- centre crossroads / abandoned outpost --- */
  { x:1120, y:700, w:90, h:66, kind:"ruin" }, { x:1320, y:690, w:100, h:66, kind:"sandstone" },
  { x:1260, y:880, w:66, h:46, kind:"bunker" },
  { x:1020, y:856, w:112, h:20, kind:"sandbag" },
  { x:1460, y:620, w:20, h:100, kind:"stonewall" },
  { x:900, y:720, w:84, h:44, kind:"wreck" },
  { x:1450, y:860, w:100, h:72, kind:"crater" },
  { x:1080, y:960, w:170, h:34, kind:"trench" },
  /* --- Zone D: Open Desert (south-centre) --- */
  { x:850, y:1000, w:280, h:100, kind:"dune" }, { x:1300, y:1010, w:300, h:105, kind:"dune" },
  { x:1000, y:1400, w:300, h:110, kind:"dune" }, { x:1500, y:1410, w:280, h:100, kind:"dune" },
  { x:620, y:1080, w:190, h:85, kind:"dune" },
  { x:760, y:1160, w:150, h:20, kind:"stonewall" }, { x:1140, y:1130, w:20, h:110, kind:"stonewall" },
  { x:1600, y:1120, w:150, h:20, kind:"stonewall" },
  { x:1020, y:1180, w:100, h:20, kind:"sandbag" }, { x:1420, y:1240, w:112, h:20, kind:"sandbag" },
  { x:900, y:1220, w:84, h:44, kind:"wreck" }, { x:1560, y:1200, w:84, h:44, kind:"wreck" },
  { x:1150, y:1380, w:104, h:74, kind:"crater" }, { x:720, y:1420, w:180, h:34, kind:"trench" },
  { x:1680, y:1020, w:86, h:64, kind:"ruin" }, { x:680, y:960, w:66, h:46, kind:"bunker" },
  { x:820, y:1340, w:56, h:56, kind:"haystack" }, { x:1380, y:1160, w:56, h:56, kind:"haystack" },
  { x:560, y:1080, w:90, h:64, kind:"rock" }, { x:1700, y:1140, w:96, h:64, kind:"rock" },
  /* --- Zone E: Abandoned Oil Refinery (south-east) --- */
  { x:1880, y:940, w:150, h:90, kind:"warehouse" }, { x:2120, y:960, w:140, h:86, kind:"warehouse" },
  { x:1900, y:1120, w:84, h:84, kind:"fueltank" }, { x:2040, y:1100, w:84, h:84, kind:"fueltank" },
  { x:2180, y:1140, w:76, h:76, kind:"fueltank" },
  { x:1880, y:1052, w:150, h:22, kind:"pipeline" }, { x:2100, y:1052, w:160, h:22, kind:"pipeline" },
  { x:1990, y:1210, w:22, h:150, kind:"pipeline" },
  { x:2246, y:880, w:50, h:50, kind:"tower" },
  { x:1810, y:1180, w:20, h:90, kind:"sandbag" },
  { x:2140, y:1280, w:86, h:64, kind:"ruin" },
  { x:2040, y:1330, w:84, h:44, kind:"wreck" },
  { x:1840, y:1360, w:170, h:34, kind:"trench" },
  /* --- oasis / blue outpost (south-west) --- */
  { x:90, y:1330, w:20, h:110, kind:"sandbag" },
  { x:90, y:1050, w:90, h:64, kind:"rock" },
  { x:430, y:1080, w:100, h:72, kind:"crater" },
  /* --- tactical layer: rocky elevated plateaus (hull-down crests), embankments,
     concrete barriers, hedgehogs / dragon's teeth at chokes (always flankable).
     Routes: north canyon->base, fortified centre village->crossroads,
     south open-desert flank; cross-links at village / crossroads / refinery. --- */
  { x:980, y:1080, w:300, h:180, kind:"hill" }, { x:560, y:1160, w:240, h:160, kind:"hill" },
  { x:1580, y:700, w:240, h:160, kind:"hill" }, { x:940, y:600, w:200, h:120, kind:"hill" },
  { x:800, y:760, w:26, h:130, kind:"embankment" }, { x:1900, y:660, w:150, h:26, kind:"embankment" },
  { x:1760, y:1080, w:26, h:140, kind:"embankment" }, { x:1120, y:560, w:140, h:26, kind:"embankment" },
  { x:980, y:800, w:120, h:18, kind:"barrier" }, { x:1650, y:820, w:18, h:120, kind:"barrier" },
  { x:380, y:1080, w:120, h:18, kind:"barrier" }, { x:2050, y:760, w:120, h:18, kind:"barrier" },
  { x:780, y:800, w:34, h:34, kind:"hedgehog" }, { x:1960, y:640, w:34, h:34, kind:"hedgehog" },
  { x:1820, y:1000, w:34, h:34, kind:"hedgehog" }, { x:1160, y:300, w:34, h:34, kind:"hedgehog" },
  { x:1350, y:1280, w:34, h:34, kind:"hedgehog" }, { x:260, y:1080, w:34, h:34, kind:"hedgehog" },
  { x:620, y:820, w:24, h:90, kind:"teeth" }, { x:1880, y:880, w:90, h:24, kind:"teeth" },
  { x:1500, y:560, w:90, h:24, kind:"teeth" }, { x:900, y:1420, w:90, h:24, kind:"teeth" },
];
const DESERT_PALMS = [
  [180,1160,22],[300,1060,19],[520,1160,21],[560,1240,18],[170,1470,20],[620,1470,19],[470,1470,18],[120,1280,19],
  [210,600,20],[660,600,19],[160,980,21],[700,980,18],[380,540,18],[560,1010,19],
  [1120,660,21],[1360,640,19],[1240,700,18],[1000,670,19],[1500,640,20],
  [820,620,19],[1540,660,18],[1290,330,17],[1240,450,17],
  [1840,880,19],[2280,1420,20],[900,960,17],[1660,1180,17],[700,1340,18],[1340,1360,17],
  [1660,360,19],[1520,860,18],[260,340,18],[520,240,17],[2100,780,18],[900,1480,17],
].map((p) => ({ x:p[0], y:p[1], r:p[2] }));
const DESERT_ZONES = [
  { id:"A", name:"Desert Village", x:450, y:820, r:125 },
  { id:"B", name:"Military Base", x:2000, y:430, r:125 },
  { id:"C", name:"Oil Refinery", x:2050, y:1240, r:125 },
];
const DESERT_ROADS = [
  { pts:[[120,820],[450,820],[850,820],[1200,820],[1550,760],[1800,700],[1990,660],[2000,560]], w:54 },
  { pts:[[450,820],[450,560],[620,520],[850,600],[1200,620],[1560,590],[1720,435],[1900,435]], w:44 },
  { pts:[[320,1300],[900,1300],[1400,1300],[1900,1300],[1855,1150]], w:48 },
  { pts:[[320,1300],[230,1080],[230,820],[450,820]], w:44 },
  { pts:[[1200,820],[1200,1120],[1200,1300]], w:42 },
  { pts:[[1550,760],[1800,920],[1855,1150]], w:42 },
  { pts:[[1175,150],[1175,260],[1245,380],[1100,520],[1200,620]], w:40 },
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
    id: "normandy", name: "Normandy", icon: "🌿",
    tagline: "Bocage hedgerows, village and beachhead",
    desc: "Golden bocage hedgerows, a stone village and the Channel beach in stylized realism. Rain and fog roll in.",
    obstacles: NORMANDY_OBSTACLES, trees: NORMANDY_TREES, zones: NORMANDY_ZONES,
    roads: NORMANDY_ROADS, decor: NORMANDY_DECOR,
    pocketSpots: [[225,786],[2055,611],[495,1300],[2215,1340]],
    minY: 178, guardY: 335, coverMinY: 380, kitMinY: 360, artyMinY: 360, supplyMinY: 420, ambushMinY: 380,
    sandSlow: 1, weatherSet: ["clear", "fog", "rain", "dust"],
    spawns: { blue: [[340,520],[440,605],[540,520]], red: [[2060,1010],[1960,1105],[1860,1010]] },
    hull: { blue: 0.6, red: Math.PI + 0.6 },
    extract: { blue: { x:430, y:520 }, red: { x:1970, y:1080 } },
    crates: { blue: [[420,620],[300,450],[520,380]], red: [[1980,980],[2100,1150],[1880,1250]] },
    kitSpots: [[700,470],[1195,825],[1850,1180],[520,1080],[1500,640],[900,1250],[1750,450],[380,820]],
    barrels: [[640,640],[905,760],[1500,640],[1750,900],[520,1080],[1100,1120],[2050,760],[380,820],[1350,420],[820,420],[1900,1300],[650,1400]],
    ltsSpots: [[350,500],[2050,500],[350,1350],[2050,1350],[1200,420],[700,1250],[1750,700]],
    ffaSpawns: [[350,500],[2050,500],[350,1350],[2050,1350],[1200,450],[700,1250],[1750,700],[520,820],[1900,1250],[900,520],[1500,1350],[1200,1100]],
    bossSpawn: [1750, 820],
    survivalSpots: [[2050,500],[2050,1150],[1500,420],[1200,1350]],
    convoyRoutes: [
      [[580,300],[580,470],[820,700],[1195,825],[1560,1010],[1850,1180]],
      [[580,300],[580,470],[700,900],[760,1280],[1300,1330],[1850,1180]],
    ],
    truckStart: { x:580, y:300, angle:Math.PI / 2, stepX:-8, stepY:95 },
    convoyDestName: "the crossroads",
    baseCenters: { blue: [430,560], red: [1970,1040] },
    ambientStructures: [
      { id:"f-a", kind:"fence", team:"blue", x:760, y:880, w:130, h:14, hp:130, maxHp:130, reload:0, label:"Fence" },
      { id:"f-b", kind:"fence", team:"red", x:1520, y:740, w:130, h:14, hp:130, maxHp:130, reload:0, label:"Fence" },
      { id:"f-c", kind:"fence", team:"blue", x:1020, y:1230, w:14, h:120, hp:130, maxHp:130, reload:0, label:"Fence" },
      { id:"radar-mid", kind:"radar", team:"red", x:1230, y:560, w:54, h:54, hp:600, maxHp:600, reload:0, label:"Radar post" },
    ],
    shrinkCenter: [1200, 820],
    zoneLabels: [],
    routes: [
      { id:"north", name:"Beach lane", role:"open", pts:[[430,520],[750,515],[1200,600],[1550,560],[1950,820],[2060,1010]] },
      { id:"centre", name:"Village road", role:"fortified", pts:[[430,620],[700,720],[1195,825],[1500,900],[1850,1180],[2060,1010]] },
      { id:"south", name:"Bocage flank", role:"flank", pts:[[430,700],[520,1080],[900,1360],[1400,1300],[1850,1180],[2060,1010]] },
    ],
  },
  desert: {
    id: "desert", name: "Operation: Desert Storm", icon: "🌵",
    tagline: "Village · military base · canyon · dunes · oil refinery",
    desc: "Bleached sandstone village, fortified base, winding canyon, open dunes and an explosive refinery in stylized realism. Sand slows you off-road; sandstorms kill visibility.",
    obstacles: DESERT_OBSTACLES, trees: DESERT_PALMS, zones: DESERT_ZONES,
    roads: DESERT_ROADS, decor: DESERT_DECOR,
    pocketSpots: [[450,760],[2000,430],[1200,820],[2055,1150]],
    minY: 64, guardY: 150, coverMinY: 130, kitMinY: 110, artyMinY: 120, supplyMinY: 160, ambushMinY: 140,
    sandSlow: 0.87, weatherSet: ["clear", "clear", "dust", "sandstorm"],
    spawns: { blue: [[300,1300],[400,1380],[220,1210]], red: [[2050,330],[2140,460],[1960,540]] },
    hull: { blue: -0.5, red: Math.PI - 0.5 },
    extract: { blue: { x:320, y:1300 }, red: { x:2000, y:430 } },
    crates: { blue: [[450,760],[320,1180],[600,980]], red: [[1900,430],[2100,470],[2050,1240]] },
    kitSpots: [[450,820],[2000,430],[2075,990],[1200,820],[1200,1240],[1200,360],[320,1180],[900,620]],
    barrels: [[1860,600],[2220,600],[1960,1080],[2140,1080],[2060,1240],[420,760],[1200,360],[1240,780],[1100,1280],[1600,1180],[460,1240],[700,520]],
    ltsSpots: [[450,820],[2050,330],[1200,360],[320,1300],[2050,1240],[1200,820],[1200,1240]],
    ffaSpawns: [[450,820],[2050,330],[320,1300],[2050,1240],[1200,360],[1200,1240],[2000,430],[700,620],[1600,820],[900,1300],[2140,460],[1200,820]],
    bossSpawn: [1250, 1180],
    survivalSpots: [[1200,300],[2050,330],[2050,1240],[900,420]],
    convoyRoutes: [
      [[300,820],[450,820],[850,820],[1200,820],[1550,760],[1800,700],[1990,660],[2000,560]],
      [[300,820],[230,820],[230,1080],[320,1300],[900,1300],[1400,1300],[1900,1300],[1855,1150],[1800,920],[1550,760],[1800,700],[1990,660],[2000,560]],
    ],
    truckStart: { x:300, y:820, angle:0, stepX:-85, stepY:0 },
    convoyDestName: "the military base",
    baseCenters: { blue: [330,1300], red: [2020,430] },
    ambientStructures: [
      { id:"f-a", kind:"fence", team:"blue", x:760, y:900, w:14, h:120, hp:130, maxHp:130, reload:0, label:"Fence" },
      { id:"f-b", kind:"fence", team:"red", x:1746, y:1080, w:14, h:120, hp:130, maxHp:130, reload:0, label:"Fence" },
      { id:"f-c", kind:"fence", team:"blue", x:1080, y:1080, w:130, h:14, hp:130, maxHp:130, reload:0, label:"Fence" },
      { id:"radar-mid", kind:"radar", team:"red", x:1240, y:660, w:54, h:54, hp:600, maxHp:600, reload:0, label:"Radar post" },
    ],
    shrinkCenter: [1200, 820],
    zoneLabels: [
      { id:"A", name:"Village", x:450, y:600 }, { id:"B", name:"Military Base", x:2000, y:255 },
      { id:"C", name:"Canyon", x:1200, y:250 }, { id:"D", name:"Open Desert", x:1200, y:990 },
      { id:"E", name:"Refinery", x:2050, y:905 },
    ],
    routes: [
      { id:"north", name:"Canyon run", role:"flank", pts:[[320,1300],[450,820],[620,520],[1175,190],[1245,335],[1245,450],[1420,620],[2000,430]] },
      { id:"centre", name:"Village road", role:"fortified", pts:[[320,1300],[450,820],[850,820],[1200,820],[1550,760],[1800,700],[2000,560],[2000,430]] },
      { id:"south", name:"Open desert", role:"open", pts:[[320,1300],[680,1240],[1060,1240],[1600,1300],[1900,1300],[2050,1240],[2000,760],[2000,430]] },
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
function setMap(id) {
  CURMAP = mapById(id);
  OBSTACLES = CURMAP.obstacles; TREES = CURMAP.trees; ZONES = CURMAP.zones;
  ROADS = CURMAP.roads; GROUND_DECOR = CURMAP.decor;
  KIT_SPOTS = CURMAP.kitSpots; CONVOY_ROUTES = CURMAP.convoyRoutes;
  MP_FFA_SPAWNS = CURMAP.ffaSpawns;
  if (!CURMAP.coverSpots) CURMAP.coverSpots = computeCoverSpots(CURMAP);
  COVER_SPOTS = CURMAP.coverSpots;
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
    objective:"Escort 3 supply trucks across the map. Ambushes will target the trucks — defend them, repair with R (hold X on controller), switch route with T.", victory:"Get at least one truck to the destination." },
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
function rectPushOut(p, r, o) {
  const cx = clamp(p.x, o.x, o.x + o.w), cy = clamp(p.y, o.y, o.y + o.h);
  const dx = p.x - cx, dy = p.y - cy, d2 = dx * dx + dy * dy;
  if (d2 >= r * r) return;
  if (d2 > 0.01) {
    const d = Math.sqrt(d2);
    p.x = cx + (dx / d) * r; p.y = cy + (dy / d) * r;
    return;
  }
  /* centre inside the rect: leave by the nearest face */
  const left = p.x - o.x, right = o.x + o.w - p.x;
  const top = p.y - o.y, bottom = o.y + o.h - p.y;
  const m = Math.min(left, right, top, bottom);
  if (m === left) p.x = o.x - r;
  else if (m === right) p.x = o.x + o.w + r;
  else if (m === top) p.y = o.y - r;
  else p.y = o.y + o.h + r;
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
      rectPushOut(p, r, o);
    }
    for (const st of G.structures) {
      if (st.hp <= 0) continue;
      rectPushOut(p, r, st);
    }
    for (let ti = 0; ti < TREES.length; ti++) {
      if (G.destroyedTrees.has(ti)) continue;
      const t = TREES[ti], dx = p.x - t.x, dy = p.y - t.y;
      const min = r + Math.max(7, t.r * 0.34), d2 = dx * dx + dy * dy;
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
    if (x > o.x - r && x < o.x + o.w + r && y > o.y - r && y < o.y + o.h + r) return true;
  }
  for (const st of G.structures) {
    if (st.hp > 0 && x > st.x - r && x < st.x + st.w + r && y > st.y - r && y < st.y + st.h + r) return true;
  }
  for (let ti = 0; ti < TREES.length; ti++) {
    if (G.destroyedTrees.has(ti)) continue;
    const t = TREES[ti];
    if (Math.hypot(x - t.x, y - t.y) < r + Math.max(7, t.r * 0.34)) return true;
  }
  return false;
}
/* guaranteed-clear spawn: spiral out from the wanted spot until free */
function clearSpawn(x, y, r) {
  r = r || 30;
  if (!pointBlocked(x, y, r)) return { x, y };
  for (let ring = 44; ring <= 360; ring += 36) {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2 + ring * 0.01;
      const nx = x + Math.cos(a) * ring, ny = y + Math.sin(a) * ring;
      if (!pointBlocked(nx, ny, r)) return { x: nx, y: ny };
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
  return e;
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
  ent.hidden = !!(still && !ent.dead && ent.hp > 0 &&
    now - (ent.lastFiredAt || 0) > 2500 && coverAt(ent.x, ent.y));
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
  return spots;
}
function nearestCoverSpot(x, y, maxD) {
  let best = null, bestD = maxD || 760;
  for (const sp of COVER_SPOTS) {
    const d = dist2(x, y, sp.x, sp.y);
    if (d < bestD && !pointBlocked(sp.x, sp.y, 26)) { bestD = d; best = sp; }
  }
  return best;
}

/* ================================================================
   Tactical layer: tank-tank separation, route following, shared
   AI combat positioning (solo + multiplayer AI use the same brain)
   ================================================================ */
const tankRadius = (e) => e.boss ? 74 : 27;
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
        /* kill only the closing speed; reversing / sliding stays free */
        for (const [e, sgn] of [[a, 1], [b, -1]]) {
          if (e.speed > 0) {
            const closing = Math.cos(e.hull) * ux * sgn + Math.sin(e.hull) * uy * sgn;
            if (closing > 0.25) e.speed *= 1 - 0.55 * closing;
          }
        }
      }
    }
    for (const e of alive) if (!e.immovable) collideCircle(e, e.boss ? 66 : 26);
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
  return moveGoal;
}
