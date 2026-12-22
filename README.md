# Normandy Tank Battle

A lightweight WWII tank warfare game that runs entirely in the browser — no build step, no assets to download. Stylized-realism procedural graphics and fully synthesized sound.

**Play:** https://omrajpurohit.github.io/normandy-tank-battle/

## Features

- 6 historic tanks: Sherman, Panzer IV, T-34/85, Tiger I, Cromwell, IS-2
- COD-style over-and-behind-the-tank POV
- **Two maps:** Normandy (beach, seawall, bocage hedgerows, village) and **Operation: Desert Storm** (village, military base, rocky canyon, open dunes, oil refinery, sandstorms)
- 8 modes: Classic (first to 30 kills), Last Tank Standing, Territory Domination, Tank Heist, Survival, Boss Battle vs Landkreuzer "Maus Prime", Convoy Protection, Base Destruction
- **Multiplayer rooms** (peer-to-peer WebRTC, up to 8 players): create a room, share the 5-letter code, play **Red vs Blue teams** or **free-for-all**, with optional AI fill
- Aim assist, 2.0s reload, repair kits, AP/HE/Smoke ammo, directional armour, landmines, destructible scenery, hiding spots, dynamic weather, battlefield events, AI personalities, squad commands
- Progression saved in your browser: XP/levels, upgrades, skins, achievements, daily challenge

## Controls

- **Keyboard:** WASD drive/turn · Arrow keys turret + aim range · Space fire · 1/2/3 ammo · F mine · Z/X/C squad commands · M mute
- **Controller:** left stick drive · right stick turret/range · RT or A fire · Y ammo · B mine · hold X repair · Start pause — with damage-scaled **hit vibration**, D-Input fallback, and a calibration flow
- **Touch:** on-screen joystick + FIRE

## Project structure

```
index.html                          Page shell (menus, HUD markup)
assets/css/game.css                 All styles
assets/js/vendor/peerjs.min.js      PeerJS (multiplayer transport, loads first)
assets/js/01-core-data-maps.js      Core state, tanks, both maps
assets/js/02-controller.js          Gamepad detection, mapping, calibration, vibration
assets/js/03-settings-lobby.js      Settings, lobby, progression UI
assets/js/04-game-engine.js         Game loop, physics, AI, modes, combat
assets/js/05-rendering.js           Stylized-realism rendering, effects
assets/js/06-minimap-hud.js         Minimap and HUD
assets/js/07-multiplayer.js         Rooms, host/guest sync (up to 8 players)
assets/js/08-input-screens-boot.js  Input, screens, boot
```

Scripts are classic (non-module) and share one scope — load order in `index.html` matters. The in-game "Download standalone file" button inlines the CSS/JS back into a single HTML file for offline/controller use.

## Deployment

Every push to `main` automatically deploys the latest version to GitHub Pages via GitHub Actions (`.github/workflows/pages.yml`).
