/* ================================================================
   Gamepad: detection (events + per-frame polling), standard  [FILE: assets/js/02-controller.js]
   (X-Input) and non-standard (D-Input) parsing, calibration,
   rumble (dual-rumble / trigger-rumble / legacy pulse /
   navigator.vibrate), and detection diagnostics.
   ================================================================ */
const PAD = { a:0, b:1, x:2, y:3, lb:4, rb:5, lt:6, rt:7, back:8, start:9, l3:10, r3:11, dUp:12, dDown:13, dLeft:14, dRight:15, home:16 };
const PAD_BUTTON_NAMES = ["A / Cross","B / Circle","X / Square","Y / Triangle","LB / L1","RB / R1","LT / L2","RT / R2","Back / Select","Start","L3","R3","D-pad ↑","D-pad ↓","D-pad ←","D-pad →","Home"];

function loadPadMapping() {
  try {
    const raw = store.get("tank-pad-mapping");
    if (!raw) return null;
    const m = JSON.parse(raw);
    const nums = [m.driveXAxis, m.driveYAxis, m.aimXAxis, m.aimYAxis, m.ammoButton, m.mineButton, m.repairButton, m.pauseButton];
    if (!nums.every((n) => Number.isInteger(n) && n >= 0 && n < 32)) return null;
    if (!Array.isArray(m.fireButtons) || m.fireButtons.length === 0) return null;
    return m;
  } catch (e) { return null; }
}
function savePadMapping(m) {
  if (m) store.set("tank-pad-mapping", JSON.stringify(m)); else store.del("tank-pad-mapping");
}
let padMapping = loadPadMapping();

function readGamepads() {
  try {
    const list = (navigator.getGamepads && navigator.getGamepads()) || [];
    return Array.from(list).filter((p) => !!p && p.connected);
  } catch (e) { return []; }
}
function padActivity(p) {
  let score = 0;
  for (const b of p.buttons) score += b.pressed ? 2 : b.value;
  for (const a of p.axes) score += Math.max(0, Math.abs(a) - 0.3);
  return score;
}
function pickGamepad(pads) {
  pads = pads || readGamepads();
  if (pads.length === 0) return null;
  return pads.find((p) => padActivity(p) > 0.05) || pads[0];
}
function snapshotPad(p) {
  const actuator = p.vibrationActuator;
  const legacy = p.hapticActuators;
  return {
    index: p.index, id: p.id, mapping: p.mapping || "",
    axes: Array.from(p.axes),
    buttons: Array.from(p.buttons).map((b) => ({ pressed: b.pressed, value: b.value })),
    actuatorType: actuator && typeof actuator.playEffect === "function" ? (actuator.type || "dual-rumble") : null,
    hapticActuators: Array.isArray(legacy) ? legacy.length : 0,
  };
}
function applyDeadzone(v, dz) {
  dz = dz == null ? 0.18 : dz;
  const a = Math.abs(v);
  if (a < dz) return 0;
  return Math.sign(v) * Math.min(1, (a - dz) / (1 - dz));
}
const padBaselines = new Map();
function baselineFor(p) {
  const key = p.index + ":" + p.id;
  let base = padBaselines.get(key);
  if (!base || base.length !== p.axes.length) { base = Array.from(p.axes); padBaselines.set(key, base); }
  return base;
}
function decodeHat(v) {
  const none = { up:false, down:false, left:false, right:false };
  if (!Number.isFinite(v) || Math.abs(v) > 1.01) return none;
  const dirs = [
    { up:true, down:false, left:false, right:false }, { up:true, down:false, left:false, right:true },
    { up:false, down:false, left:false, right:true }, { up:false, down:true, left:false, right:true },
    { up:false, down:true, left:false, right:false }, { up:false, down:true, left:true, right:false },
    { up:false, down:false, left:true, right:false }, { up:true, down:false, left:true, right:false },
  ];
  const idx = Math.round((v + 1) / (2 / 7));
  if (idx < 0 || idx > 7) return none;
  if (Math.abs(v - (-1 + idx * (2 / 7))) > 0.1) return none;
  return dirs[idx];
}
/* Parse a pad into gameplay input. Calibrated mapping wins; standard
   mapping uses the usual indices; D-Input auto-detects the right-stick
   axis pair by deviation from rest baseline, reads the hat D-pad, and
   uses tolerant button candidates. */
function parsePad(p, mapping) {
  const ax = (i) => (p.axes[i] == null ? 0 : p.axes[i]);
  const pressedAt = (i) => !!(p.buttons[i] && p.buttons[i].pressed);
  const valueAt = (i) => (p.buttons[i] ? p.buttons[i].value : 0);
  const pressed = Array.from({ length: Math.max(17, p.buttons.length) }, (_, i) => pressedAt(i));
  const standard = p.mapping === "standard" && !mapping;
  const dpad = { up: pressedAt(PAD.dUp), down: pressedAt(PAD.dDown), left: pressedAt(PAD.dLeft), right: pressedAt(PAD.dRight) };
  if (!standard && p.axes.length > 9) {
    const hat = decodeHat(ax(9));
    if (hat) { dpad.up = dpad.up || hat.up; dpad.down = dpad.down || hat.down; dpad.left = dpad.left || hat.left; dpad.right = dpad.right || hat.right; }
  }
  let driveX, driveY, aimX, aimY;
  if (mapping) {
    driveX = applyDeadzone(ax(mapping.driveXAxis) * mapping.driveXSign);
    driveY = applyDeadzone(ax(mapping.driveYAxis) * mapping.driveYSign);
    aimX = applyDeadzone(ax(mapping.aimXAxis) * mapping.aimXSign);
    aimY = applyDeadzone(ax(mapping.aimYAxis) * mapping.aimYSign);
  } else if (standard) {
    driveX = applyDeadzone(ax(0)); driveY = applyDeadzone(ax(1));
    aimX = applyDeadzone(ax(2)); aimY = applyDeadzone(ax(3));
  } else {
    driveX = applyDeadzone(ax(0)); driveY = applyDeadzone(ax(1));
    const base = baselineFor(p);
    const pairs = [[2,3],[3,4],[4,5]];
    let best = [2,3], bestScore = -Infinity;
    for (const pair of pairs) {
      const xi = pair[0], yi = pair[1];
      if (yi >= p.axes.length) continue;
      const dev = Math.hypot(ax(xi) - (base[xi] || 0), ax(yi) - (base[yi] || 0));
      const parked = (Math.abs(base[xi] || 0) > 0.5 ? 1 : 0) + (Math.abs(base[yi] || 0) > 0.5 ? 1 : 0);
      const score = dev - parked * 0.6;
      if (score > bestScore) { bestScore = score; best = pair; }
    }
    aimX = applyDeadzone(ax(best[0])); aimY = applyDeadzone(ax(best[1]));
  }
  if (dpad.left) driveX = -1;
  if (dpad.right) driveX = 1;
  if (dpad.up) driveY = -1;
  if (dpad.down) driveY = 1;
  let fire, boost, actions;
  if (mapping) {
    fire = mapping.fireButtons.some((i) => pressedAt(i) || valueAt(i) > 0.25);
    boost = pressedAt(PAD.lt) || valueAt(PAD.lt) > 0.25 || pressedAt(PAD.l3);
    const used = new Set(mapping.fireButtons.concat([mapping.ammoButton, mapping.mineButton, mapping.repairButton, mapping.pauseButton]));
    actions = {
      ammo: pressedAt(mapping.ammoButton), mine: pressedAt(mapping.mineButton),
      repair: pressedAt(mapping.repairButton), pause: pressedAt(mapping.pauseButton),
      smoke: !used.has(PAD.lb) && pressedAt(PAD.lb),
      track: !used.has(PAD.rb) && pressedAt(PAD.rb),
      special: !used.has(PAD.r3) && pressedAt(PAD.r3),
      squadPrev: dpad.left, squadNext: dpad.right,
      scoreboard: !used.has(PAD.back) && pressedAt(PAD.back),
      back: pressedAt(PAD.b),
      confirm: fire || pressedAt(mapping.pauseButton),
    };
  } else if (standard) {
    fire = valueAt(PAD.rt) > 0.25 || pressedAt(PAD.a);
    boost = valueAt(PAD.lt) > 0.25 || pressedAt(PAD.l3);
    actions = {
      ammo: pressedAt(PAD.y), mine: pressedAt(PAD.b), repair: pressedAt(PAD.x),
      smoke: pressedAt(PAD.lb), track: pressedAt(PAD.rb), special: pressedAt(PAD.r3),
      pause: pressedAt(PAD.start), squadPrev: dpad.left, squadNext: dpad.right,
      scoreboard: pressedAt(PAD.back), back: pressedAt(PAD.b),
      confirm: fire || pressedAt(PAD.start),
    };
  } else {
    const anyPressed = (idx) => idx.some((i) => pressedAt(i) || valueAt(i) > 0.25);
    fire = anyPressed([0, 5, 6, 7]);
    boost = pressedAt(10) && !anyPressed([8, 9, 11]);
    actions = {
      ammo: pressedAt(3), mine: pressedAt(1), repair: pressedAt(2),
      smoke: pressedAt(4), track: false, special: false,
      pause: anyPressed([9, 11]), squadPrev: dpad.left, squadNext: dpad.right,
      scoreboard: anyPressed([8, 10]), back: pressedAt(1),
      confirm: fire || anyPressed([9, 11]),
    };
  }
  return { driveX, driveY, aimX, aimY, fire, boost, repairHeld: actions.repair, pressed, dpad, actions };
}
function detectAxisResponse(baseline, current) {
  let best = null;
  for (let i = 0; i < current.length; i++) {
    const dev = (current[i] || 0) - (baseline[i] || 0);
    if (Math.abs(dev) > 0.5 && (!best || Math.abs(dev) > best.magnitude)) {
      best = { axis: i, sign: dev > 0 ? -1 : 1, magnitude: Math.abs(dev) };
    }
  }
  return best;
}
function detectButtonResponse(baseline, current) {
  for (let i = 0; i < current.length; i++) {
    const now = current[i], was = baseline[i];
    if ((now.pressed || now.value > 0.5) && !(was && (was.pressed || was.value > 0.5))) return i;
  }
  return null;
}
/* ---------- rumble ---------- */
function actuatorOf(pad) {
  if (!pad) return null;
  const a = pad.vibrationActuator;
  return a && typeof a.playEffect === "function" ? a : null;
}
function effectParams(type, duration, strong, weak) {
  const c01 = (v) => clamp(v, 0, 1);
  return type === "trigger-rumble"
    ? { duration: Math.round(duration), startDelay: 0, leftTrigger: c01(strong), rightTrigger: c01(weak), strongMagnitude: c01(strong), weakMagnitude: c01(weak) }
    : { duration: Math.round(duration), startDelay: 0, strongMagnitude: c01(strong), weakMagnitude: c01(weak) };
}
function rumblePad(pad, opts) {
  if (!pad) return false;
  try {
    const actuator = actuatorOf(pad);
    if (actuator) {
      const first = actuator.type === "trigger-rumble" ? "trigger-rumble" : "dual-rumble";
      const second = first === "dual-rumble" ? "trigger-rumble" : "dual-rumble";
      const result = actuator.playEffect(first, effectParams(first, opts.duration, opts.strong, opts.weak));
      if (result && typeof result.catch === "function") {
        result.catch(() => {
          try {
            const retry = actuator.playEffect(second, effectParams(second, opts.duration, opts.strong, opts.weak));
            if (retry && typeof retry.catch === "function") retry.catch(() => {});
          } catch (e) { /* rumble is optional */ }
        });
      }
      return true;
    }
    const legacy = pad.hapticActuators;
    const first = legacy && legacy[0];
    if (first && typeof first.pulse === "function") {
      const result = first.pulse(clamp(Math.max(opts.strong, opts.weak), 0, 1), Math.round(opts.duration));
      if (result && typeof result.catch === "function") result.catch(() => {});
      return true;
    }
  } catch (e) { /* rumble is optional */ }
  return false;
}
function vibrateDevice(pattern) {
  try { if (typeof navigator.vibrate === "function") return navigator.vibrate(pattern); } catch (e) { /* optional */ }
  return false;
}
async function testVibrationDetailed() {
  const pad = pickGamepad();
  const errors = [];
  if (pad) {
    const actuator = actuatorOf(pad);
    if (actuator) {
      for (const type of ["dual-rumble", "trigger-rumble"]) {
        try {
          await actuator.playEffect(type, effectParams(type, 700, 1, 0.85));
          return { ok: true, via: type, message: "Rumble sent via " + type + " — your controller should have vibrated strongly for about a second." };
        } catch (e) { errors.push(type + ": " + (e instanceof Error ? e.name + ": " + e.message : String(e))); }
      }
    }
    const legacy = pad.hapticActuators;
    if (legacy && legacy[0] && legacy[0].pulse) {
      try {
        await legacy[0].pulse(1, 700);
        return { ok: true, via: "pulse", message: "Rumble sent via the legacy haptic pulse — your controller should have vibrated." };
      } catch (e) { errors.push("pulse: " + (e instanceof Error ? e.name + ": " + e.message : String(e))); }
    }
    if (!actuator && !(legacy && legacy.length)) {
      if (vibrateDevice([150, 60, 250])) {
        return { ok: false, via: "device", message: "No vibration actuator is exposed by the browser for this controller, so this device vibrated instead. On a Zebronics Max Fury, press MODE until LED1, LED2 and LED3 are on (X-Input) — D-Input often hides vibration from browsers." };
      }
      return { ok: false, via: "none", message: "No vibration actuator is exposed by the browser for this controller and this device can't vibrate. On a Zebronics Max Fury, press MODE until LED1, LED2 and LED3 are on (X-Input) — D-Input often hides vibration from browsers." };
    }
  }
  if (vibrateDevice([150, 60, 250])) {
    return { ok: false, via: "device", message: pad
      ? "Controller rumble failed (" + errors.join("; ") + "), so this device vibrated instead. Try X-Input mode (Max Fury: MODE until LED1+LED2+LED3)."
      : "No controller detected, so this device vibrated instead (phone/tablet fallback). Connect the controller and press any button, then test again." };
  }
  return { ok: false, via: "none", message: pad
    ? "Couldn't vibrate the controller (" + errors.join("; ") + "). Try X-Input mode (Max Fury: MODE until LED1+LED2+LED3) and test again."
    : "Couldn't vibrate: no controller detected and this device doesn't support vibration. Connect a controller and press any button, then test again." };
}
/* ---------- detection diagnostics ---------- */
let lastPadEvent = null;
function collectPadDiagnostics() {
  const doc = document;
  const policyObj = doc.permissionsPolicy || doc.featurePolicy;
  let policy = "unknown";
  if (policyObj && typeof policyObj.allowsFeature === "function") {
    try { policy = policyObj.allowsFeature("gamepad") ? "allowed" : "blocked"; }
    catch (e) { policy = "unknown"; }
  }
  const apiAvailable = typeof navigator.getGamepads === "function";
  let rawLength = 0, rawPads = 0, rawNulls = 0, error = null;
  if (apiAvailable) {
    try {
      const raw = navigator.getGamepads() || [];
      rawLength = raw.length;
      for (const entry of raw) { if (entry && entry.connected) rawPads++; else rawNulls++; }
    } catch (e) { error = e instanceof Error ? e.name + ": " + e.message : String(e); }
  }
  const d = {
    secureContext: !!window.isSecureContext,
    embedded: window.self !== window.top,
    hasFocus: (() => { try { return doc.hasFocus(); } catch (e) { return false; } })(),
    policy, apiAvailable, rawLength, rawPads, rawNulls, error, lastEvent: lastPadEvent,
  };
  d.verdict = padVerdict(d);
  return d;
}
function padVerdict(d) {
  if (d.rawPads > 0) return "Controller is visible to the game — if controls still don't respond, use the readout/calibration above.";
  if (!d.apiAvailable) return "This browser or app webview does not expose the Gamepad API at all, so no controller can be seen here. Download the standalone file above and open it in Chrome or Edge on the computer the controller is plugged into.";
  if (!d.secureContext && location.protocol !== "file:") return "This page is not a secure context (HTTPS), and browsers hide gamepads on insecure pages. The downloaded file opened in Chrome/Edge works.";
  if (d.policy === "blocked") return "Gamepad access is blocked by the embedding (Permissions-Policy): this page is not allowed to see any controller, no matter what you press. Download the standalone game file (button at the top) and open it directly in Chrome/Edge — there the controller and vibration work, just like on the tester site.";
  if (d.error) return "navigator.getGamepads() threw an error (" + d.error + ") — the browser is refusing gamepad access to this page. The downloaded file opened directly in Chrome/Edge bypasses this.";
  if (!d.hasFocus) return "This page doesn't have focus right now. Click/tap the game first, then press any button on the controller — browsers only reveal it after that.";
  return d.embedded
    ? "The browser is not exposing any controller to this embedded page yet — even if a gamepad tester website sees it in the same browser, the embedding/focus rules here can differ. Click the orange button above, then press A on the controller (Max Fury in X-Input: LED1+LED2+LED3) and watch this panel. If still nothing, download the standalone file and open it in Chrome/Edge."
    : "The browser is not exposing any controller to this page yet. Click the orange button above, then press A on the controller (Max Fury in X-Input: LED1+LED2+LED3) and watch this panel. If a gamepad tester website sees it in the same browser but this page still doesn't after replugging, the diagnostics lines above pinpoint the blocker.";
}
