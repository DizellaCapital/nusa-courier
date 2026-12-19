# NUSA COURIER

A low-poly bush-plane courier run over a volcanic Indonesian archipelago at golden hour.
Take off from a coastal dirt strip, thread five glowing rings up the volcano valley, drop a
cargo crate onto a target raft in the bay, and put down on a short mountain strip before the
fuel runs out. Three linked sorties, then free flight.

![make.fun badge](https://make.fun/badge/best-flight-game-20261219-1200.svg)
![rank](https://make.fun/badge/best-flight-game-20261219-1200/DizellaCapital/nusa-courier/rank.svg)
![reward](https://make.fun/badge/best-flight-game-20261219-1200/DizellaCapital/nusa-courier/reward.svg)

Play it in any desktop browser: `game/index.html` loads `vendor/three.min.js` and the modules
in `game/src/`, all offline, no build step, no network requests.

- `game/src/main.js` — boot, the title → briefing → flying → debrief state machine, and the
  screenshot scenarios (`?shot=cover`, `?shot=cockpit`, `?shot=rings`, `?shot=drop`).
- `game/src/physics.js` — the arcade flight model, ground handling, wind, fuel, damage and
  the landing grade read from vertical speed and bank at touchdown.
- `game/src/plane.js` — the aircraft mesh, prop, gear, smoke and the cargo crate.
- `game/src/world.js` — the heightfield archipelago, ocean, trees, both strips, the five
  rings, the target raft, the windsock and the hut.
- `game/src/camera.js` — chase, cockpit and cinematic-orbit cameras with a non-fighting lag.
- `game/src/hud.js` — the flown HUD: heading tape, altitude/vario, airspeed, throttle and
  fuel bars, and the canvas cockpit panel (artificial horizon, RPM, fuel, compass, lamps).
- `game/src/missions.js` — the three sortie definitions, ring logic, crate drop and scoring.
- `game/src/input.js` — keyboard and mouse mapping.
- `game/src/audio.js` — procedural WebAudio engine, wind and ring chimes.
- `game/src/random.js` — seeded PRNG and value noise for a deterministic world.

Controls: `W`/`S` pitch, `A`/`D` roll, `Q`/`E` rudder, `Shift`/`Ctrl` throttle up/down,
`C` camera, `B` brakes, `Space` drop cargo, `R` restart, `M` mute. Mouse drag orbits the
chase camera.

Built for the make.fun bounty *best flight game* (opens 2026-12-19T12:00Z, closes
2026-12-20T12:00Z): <https://make.fun/c/best-flight-game-20261219-1200>.