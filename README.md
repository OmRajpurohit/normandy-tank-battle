# Normandy Tank Battle

A lightweight WWII tank warfare game that runs entirely in the browser — one self-contained `index.html`, no build step, no assets to download.

**Play:** https://omrajpurohit.github.io/normandy-tank-battle/

## Features

- 6 historic tanks: Sherman, Panzer IV, T-34/85, Tiger I, Cromwell, IS-2
- COD-style over-and-behind-the-tank POV on a Normandy map (beach, seawall, bocage hedgerows, village, crossroads)
- 8 solo modes vs AI: Classic (first to 30 kills), Last Tank Standing, Territory Domination, Tank Heist, Survival, Boss Battle vs Landkreuzer "Maus Prime", Convoy Protection, Base Destruction
- **Multiplayer rooms** (peer-to-peer WebRTC): create a room, share the 5-letter code, play **Red vs Blue teams** or **free-for-all**, with optional AI fill
- Aim assist, 2.0s reload, repair kits, AP/HE/Smoke ammo, directional armour, landmines, destructible scenery, dynamic weather, battlefield events, AI personalities, squad commands
- Progression saved in your browser: XP/levels, upgrades, skins, achievements, daily challenge
- Procedural graphics and fully synthesized sound effects (no audio files)

## Controls

- **Keyboard:** WASD drive/turn · Arrow keys turret + aim range · Space fire · 1/2/3 ammo · F mine · Z/X/C squad commands · M mute
- **Controller:** left stick drive · right stick turret/range · RT or A fire · Y ammo · B mine · hold X repair · Start pause — with damage-scaled **hit vibration**, D-Input fallback, and a calibration flow
- **Touch:** on-screen joystick + FIRE

## Deployment

Every push to `main` automatically deploys the latest version to GitHub Pages via GitHub Actions (`.github/workflows/pages.yml`).
