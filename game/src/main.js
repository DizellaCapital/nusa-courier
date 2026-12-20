// Bootstraps the renderer, world, aircraft, camera, HUD, audio and input, and
// runs the title -> briefing -> flying -> debrief state machine. Also the
// ?shot=<name> scenario renderer used to capture the game's screenshots.

// three.js arrives as the classic vendored script and exposes the global THREE.
import { createWorld } from './world.js';
import { createPlane } from './plane.js';
import { createCameraRig } from './camera.js';
import { createInput } from './input.js';
import { createHUD } from './hud.js';
import { createAudio } from './audio.js';
import { createState, updateFlight, PHYS } from './physics.js';
import { createSortie } from './missions.js';

const params = new URLSearchParams(location.search);
const shotName = params.get('shot');
let shotFrozen = false;
document.body.dataset.phase = 'boot:start';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.8;
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.domElement.className = 'webgl';
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 5000);

const world = createWorld(scene);
document.body.dataset.phase = 'boot:world';
const plane = createPlane(scene);
scene.add(plane.group);
document.body.dataset.phase = 'boot:plane';
const cameraRig = createCameraRig(camera, world);
const input = createInput();
const audio = createAudio();
const hud = createHUD({
  hud: document.getElementById('hud'),
  tape: document.getElementById('tape'),
  altValue: document.getElementById('alt-value'),
  veloValue: document.getElementById('velo'),
  speedValue: document.getElementById('speed-value'),
  throttleFill: document.getElementById('throttle-fill'),
  fuelFill: document.getElementById('fuel-fill'),
  hullLamp: document.getElementById('hull-lamp'),
  missionText: document.getElementById('mission-text'),
  subtitle: document.getElementById('subtitle'),
  warning: document.getElementById('warning'),
  panel: document.getElementById('panel'),
  panelCtx: document.getElementById('panel').getContext('2d'),
});
document.body.dataset.phase = 'boot:hud';

const STARTS = [
  { x: -280, y: 0, z: -70, yaw: Math.PI },
  { x: -280, y: 0, z: -70, yaw: Math.PI },
  { x: 580, y: 240, z: 40, yaw: Math.PI },
];

const state = createState(new THREE.Vector3(STARTS[0].x, STARTS[0].y, STARTS[0].z), STARTS[0].yaw);
let sortie = createSortie(0, world);
let mode = 'title';
let currentSortie = 0;
let elapsed = 0;
let lastGrade = null;
let pendingDebrief = false;
let debriefTimer = 0;
let engineWarned = false;
let cameraMode = 'chase';
let freeFlight = false;

const hudRoot = document.getElementById('hud');
const titleScreen = document.getElementById('title-screen');
const briefingScreen = document.getElementById('briefing-screen');
const debriefScreen = document.getElementById('debrief-screen');
const freeScreen = document.getElementById('free-screen');

function yawTo(dx, dz) {
  return Math.atan2(-dx, -dz);
}

function showScreen(name) {
  titleScreen.classList.toggle('hidden', name !== 'title');
  briefingScreen.classList.toggle('hidden', name !== 'briefing');
  debriefScreen.classList.toggle('hidden', name !== 'debrief');
  freeScreen.classList.toggle('hidden', name !== 'free');
}

function setHudVisible(visible) {
  hudRoot.style.display = visible ? 'block' : 'none';
}

function resetSortie(index) {
  currentSortie = index;
  freeFlight = false;
  sortie = createSortie(index, world);
  const start = STARTS[index];
  state.position.set(start.x, start.y, start.z);
  state.quaternion.setFromEuler(new THREE.Euler(0, start.yaw, 0));
  state.velocity.set(0, 0, 0);
  state.throttle = 0.35;
  state.fuel = 100;
  state.hull = 100;
  state.onGround = true;
  state.engineOut = false;
  state.crashed = false;
  state.touchdownVs = 0;
  state.touchdownGrade = null;
  plane.spawn(state.position, start.yaw);
  plane.group.visible = true;
  sortie.reset(state, plane);
  lastGrade = null;
  pendingDebrief = false;
  debriefTimer = 0;
  engineWarned = false;
  mode = 'flying';
  setHudVisible(true);
  hud.setPanelVisible(false);
  cameraRig.setMode('chase');
  cameraMode = 'chase';
  hud.setSubtitle(sortie.def.hint, 4000);
  audio.init();
}

function startSortie(index) {
  resetSortie(index);
  showScreen('none');
}

function buildInput(raw) {
  return {
    pitch: raw.pitch,
    roll: raw.roll,
    yaw: raw.yaw,
    throttleUp: raw.throttleUp,
    throttleDown: raw.throttleDown,
    brakes: raw.brakes,
    flaps: raw.flaps,
  };
}

function cycleCamera() {
  if (cameraMode === 'chase') {
    cameraMode = 'cockpit';
    cameraRig.setMode('cockpit');
    hud.setPanelVisible(true);
  } else if (cameraMode === 'cockpit') {
    cameraMode = 'orbit';
    cameraRig.setMode('orbit');
    hud.setPanelVisible(false);
  } else {
    cameraMode = 'chase';
    cameraRig.setMode('chase');
    hud.setPanelVisible(false);
  }
}

function dropCrate() {
  if (!sortie || mode !== 'flying') return;
  if (!sortie.canDrop(state)) return;
  sortie.drop(state, plane);
  const mesh = plane.crate;
  if (mesh.parent) mesh.parent.remove(mesh);
  scene.add(mesh);
  mesh.position.copy(sortie.crate.position);
  mesh.quaternion.copy(sortie.crate.quaternion);
  mesh.visible = true;
  hud.say('CRATE DROPPED · WATCH IT LAND', 2600);
  audio.chime();
}

function openDebrief() {
  if (mode !== 'flying') return;
  mode = 'debrief';
  const stats = sortie.debrief(state, { grade: lastGrade });
  const verdict = document.getElementById('debrief-verdict');
  const statsEl = document.getElementById('debrief-stats');
  const name = document.getElementById('debrief-name');
  const nextBtn = document.getElementById('next-btn');

  if (stats.failed) {
    verdict.textContent = 'CRASHED — THE SORTIE IS LOST';
    verdict.className = 'debrief-verdict bad';
  } else if (stats.complete) {
    verdict.textContent = `SORTIE COMPLETE · SCORE ${stats.score}`;
    verdict.className = 'debrief-verdict good';
  } else {
    verdict.textContent = 'SORTIE NOT COMPLETE';
    verdict.className = 'debrief-verdict';
  }

  name.textContent = `${stats.name} — DEBRIEF`;
  const rows = [
    ['Time', `${stats.time.toFixed(1)} s`],
    ['Fuel left', `${Math.round(stats.fuel)}%`],
    ['Hull', `${Math.round(stats.hull)}%`],
    ['Landing', stats.grade ?? '—'],
    ['Rings', defRings(stats)],
    ['Crate off target', stats.crateLanded ? `${stats.crateDistance.toFixed(0)} m` : 'not dropped'],
    ['Ring tight', stats.ringTight ? `${Math.round(stats.ringTight)} m` : '—'],
    ['Track offset', stats.trackOffset ? `${Math.abs(stats.trackOffset).toFixed(1)} m` : '—'],
  ];
  statsEl.innerHTML = rows
    .map(([k, v]) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div></div>`)
    .join('');
  if (stats.scores) {
    const parts = Object.entries(stats.scores).map(([k, v]) => `${k} ${v}`).join(' · ');
    statsEl.insertAdjacentHTML(
      'beforeend',
      `<div class="stat" style="grid-column:1/-1"><div class="k">Score breakdown</div><div class="v" style="font-size:14px;line-height:1.4">${parts}</div></div>`,
    );
  }

  if (currentSortie < 2) {
    nextBtn.textContent = 'Next sortie';
  } else {
    nextBtn.textContent = 'Free flight';
  }
  showScreen('debrief');
  recordBest(stats);
  audio.thud();
}

function defRings(stats) {
  return sortie.def.id === 'delivery' ? `${stats.ringsHit} / 5` : '—';
}

function showFree() {
  mode = 'free';
  freeFlight = true;
  if (sortie) {
    sortie.crate.active = false;
    plane.crate.visible = false;
  }
  document.getElementById('free-body').textContent =
    `All three sorties flown. Best score so far: ${best}. The archipelago is yours — full fuel, no objectives. R relaunches a fresh sortie at the coastal strip.`;
  showScreen('free');
  setHudVisible(true);
}

let best = 0;

function recordBest(stats) {
  if (stats.complete && stats.score > best) best = stats.score;
}

// ---- input to action
document.getElementById('start-btn').addEventListener('click', () => {
  audio.init();
  showBriefing(0);
});
document.getElementById('fly-btn').addEventListener('click', () => {
  audio.init();
  startSortie(currentSortie);
});
document.getElementById('next-btn').addEventListener('click', () => {
  audio.init();
  if (currentSortie < 2) startSortie(currentSortie + 1);
  else showFree();
});
document.getElementById('free-btn').addEventListener('click', () => {
  audio.init();
  showScreen('none');
  mode = 'free';
  freeFlight = true;
  setHudVisible(true);
});

function showBriefing(index) {
  const def = sortie.def;
  document.getElementById('briefing-kicker').textContent = `Sortie ${index + 1} / 3 · ${def.name}`;
  document.getElementById('briefing-name').textContent = def.name;
  document.getElementById('briefing-body').innerHTML =
    `<ul>${def.briefing.map((line) => `<li>${line}</li>`).join('')}</ul>` +
    `<p style="color:var(--amber-bright)">Objective: ${def.hint}</p>` +
    `<p style="font-size:13px;color:var(--amber-dim)">Score: ring tightness / crate distance / landing grade / fuel left / hull / time. A hard arrival damages the hull; the sortie is lost only when the hull reaches zero.</p>` +
    `<div class="controls"><b>Throttle</b><span>Shift up / Ctrl down</span><b>Landing</b><span>touch down under 1.5 m/s vertical speed for a smooth grade</span></div>`;
  showScreen('briefing');
}

// ---- the loop
const clock = { last: performance.now() };

function update(dt) {
  elapsed += dt;
  const raw = input.read();

  if (raw.mute) audio.toggleMute();
  if (raw.camera && mode === 'flying') cycleCamera();
  if (raw.restart && mode === 'flying') {
    resetSortie(currentSortie);
    return;
  }
  if (raw.restart && mode === 'free') {
    resetSortie(0);
    return;
  }
  if (raw.drop && mode === 'flying') dropCrate();

  if (mode === 'flying') {
    if (pendingDebrief) {
      debriefTimer -= dt * 1000;
      if (debriefTimer <= 0) openDebrief();
    } else {
      let events;
      if (shotFrozen) {
        // Frozen renders still show a live instrument panel, prop and flame.
        state.airSpeed = state.velocity.length();
        plane.update(dt, state.throttle, state.hull, state.airSpeed, false, state.engineOut);
        events = { crashed: false, landed: false, grade: null, engineOut: false };
      } else {
        events = updateFlight(state, buildInput(raw), dt, world, plane);
      }
      handleEvents(events);
      const result = sortie.update(dt, state, events);
      if (result.complete && !pendingDebrief) {
        pendingDebrief = true;
        debriefTimer = 1500;
      }
      if (result.failed && !pendingDebrief) {
        pendingDebrief = true;
        debriefTimer = 1900;
      }
    }
  } else if (mode === 'free') {
    const events = updateFlight(state, buildInput(raw), dt, world, plane);
    if (events.engineOut && !engineWarned) {
      engineWarned = true;
      hud.say('ENGINE OUT — GLIDE', 3000);
    }
  }

  // sync the aircraft and the dropped crate to the physics state
  plane.group.position.copy(state.position);
  plane.group.quaternion.copy(state.quaternion);
  if (sortie && sortie.crate.active) {
    const mesh = plane.crate;
    mesh.position.copy(sortie.crate.position);
    mesh.quaternion.copy(sortie.crate.quaternion);
  }

  world.update(dt, elapsed, state.position, state.quaternion);
  cameraRig.update(dt, state, input.consumeMouse(), elapsed);
  const missionView = mode === 'free' ? null : { hud: (s) => sortie.def.hud(s, sortie.ctx) };
  hud.update(state, missionView, { grade: lastGrade }, dt);
  audio.update(dt, state, state.airSpeed, state.onGround);
}

function handleEvents(events) {
  if (events.engineOut && !engineWarned) {
    engineWarned = true;
    hud.say('ENGINE OUT — GLIDE', 3000);
  }
  if (events.landed) {
    lastGrade = events.grade;
    state.touchdownGrade = events.grade;
    const vs = Math.abs(state.touchdownVs);
    const text = {
      FLAIR: 'FLAIR — PERFECT TOUCHDOWN',
      SMOOTH: `TOUCHDOWN ${vs.toFixed(1)} m/s — SMOOTH`,
      HARD: `HARD TOUCHDOWN ${vs.toFixed(1)} m/s`,
      GEAR: 'GEAR COLLAPSE — TAXI CAREFULLY',
      CRASH: 'CRASH',
    }[events.grade] ?? 'LANDED';
    hud.say(text, 3200);
    audio.thud();
  }
  if (events.groundDamage && !events.landed && !events.crashed) {
    hud.say(`DAMAGE −${Math.round(events.groundDamage)}% HULL`, 1800);
    audio.thud();
  }
  if (events.crashed) {
    plane.explode(scene);
    cameraRig.setShake(1.4);
    audio.thud();
    hud.say('CRASH — HULL LOST', 2600);
  } else if (events.groundDamage) {
    cameraRig.setShake(0.4 + events.groundDamage / 120);
  } else if (events.landed && (events.grade === 'HARD' || events.grade === 'GEAR')) {
    cameraRig.setShake(0.55);
  }
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---- shot scenarios for the four screenshots
const SHOTS = {
  cover: {
      index: 0,
      position: [-40, 90, 140],
      yaw: yawTo(-170 + 40, 0 - 140),
      bank: 0.12,
      pitch: -0.05,
      speed: 46,
      throttle: 0.75,
      camera: 'cine',
      freeze: true,
    },
    cockpit: {
      index: 0,
      position: [-120, 130, 140],
      yaw: yawTo(-280 + 120, 0 - 140),
      pitch: -0.05,
      speed: 55,
      throttle: 0.6,
      camera: 'cockpit',
      freeze: true,
    },
    rings: {
      index: 0,
      position: [178, 152, -178],
      yaw: yawTo(-95 - 178, 6 + 178),
      pitch: -0.02,
      speed: 52,
      throttle: 0.8,
      camera: 'cine',
      freeze: true,
    },
    drop: {
      index: 1,
      position: [85, 38, 288],
      yaw: yawTo(0, 1),
      pitch: 0,
      speed: 46,
      throttle: 0.55,
      camera: 'chase',
      freeze: true,
    },
  };

function startShot(name) {
  const shot = SHOTS[name];
  if (!shot) return;
  shotFrozen = !!shot.freeze;
  // A screenshot override: ?shot=cover&cam=chase picks the camera for a render.
  const wantCam = new URLSearchParams(location.search).get('cam') || shot.camera;
  mode = 'flying';
  freeFlight = false;
  pendingDebrief = false;
  debriefTimer = 0;
  currentSortie = shot.index;
  sortie = createSortie(shot.index, world);
  state.position.set(...shot.position);
  const groundY = world.heightAt(state.position.x, state.position.z);
  state.position.y = Math.max(state.position.y, groundY + 42);
  state.quaternion.setFromEuler(new THREE.Euler(shot.pitch ?? 0, shot.yaw, shot.bank ?? 0));
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(state.quaternion);
  state.velocity.copy(forward).multiplyScalar(shot.speed);
  state.throttle = shot.throttle;
  state.fuel = 100;
  state.hull = 100;
  state.onGround = false;
  state.engineOut = false;
  state.crashed = false;
  plane.spawn(state.position, shot.yaw);
  plane.group.quaternion.copy(state.quaternion);
  plane.group.position.copy(state.position);
  plane.group.visible = true;
  sortie.reset(state, plane);
  if (wantCam === 'cockpit') {
    cameraMode = 'cockpit';
    cameraRig.setMode('cockpit');
    hud.setPanelVisible(true);
  } else if (wantCam === 'cine') {
    cameraMode = 'cine';
    cameraRig.setMode('cine');
    hud.setPanelVisible(false);
  } else if (wantCam === 'dropcam') {
    cameraMode = 'dropcam';
    cameraRig.setMode('dropcam');
    hud.setPanelVisible(false);
  } else {
    cameraMode = 'chase';
    cameraRig.setMode('chase');
    hud.setPanelVisible(false);
  }
  if (name === 'drop') {
    sortie.crate.active = true;
    sortie.crate.landed = false;
    const crateGround = world.heightAt(85, 334);
    sortie.crate.position.set(85, Math.max(24, crateGround + 14), 334);
    sortie.crate.velocity.set(0, -3, 0);
    sortie.crate.angular.set(0.8, 1.4, 0.6);
    const mesh = plane.crate;
    if (mesh.parent) mesh.parent.remove(mesh);
    scene.add(mesh);
    mesh.visible = true;
    mesh.position.copy(sortie.crate.position);
    mesh.quaternion.copy(sortie.crate.quaternion);
  }
  document.querySelectorAll('.screen').forEach((el) => el.classList.add('hidden'));
  setHudVisible(true);
  hud.setSubtitle(name === 'drop' ? 'CRATE DOWN · WATCH IT LAND' : sortie.def.hint, 5000);
  document.body.dataset.phase = 'shot:' + name;
}

if (shotName) startShot(shotName);
else {
  // menu view: the courier parked on the coastal strip, world alive behind the card
  document.body.dataset.phase = 'boot:before-menu';
  plane.spawn(new THREE.Vector3(STARTS[0].x, STARTS[0].y, STARTS[0].z + 40), STARTS[0].yaw);
  sortie.reset(state, plane);
  document.body.dataset.phase = 'boot:after-reset';
  mode = 'title';
  setHudVisible(false);
  showScreen('title');
  document.body.dataset.phase = 'boot:done';
}

function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - clock.last) / 1000));
  clock.last = now;
  update(dt);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);