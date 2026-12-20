// The three linked sorties: definitions, ring logic, the cargo drop and its
// physics, scoring, and the readout the HUD shows while flying.

// three.js arrives as the classic vendored script and exposes the global THREE.

const RAFT = { x: 85, z: 345, deckY: 2.2 };
const SEA_LEVEL = -4;

const STRIPS = {
  mountain: { x: 580, z: 0, hx: 24, hz: 92 },
  coastal: { x: -280, z: 0, hx: 36, hz: 120 },
};

function inStrip(strip, x, z) {
  return Math.abs(x - strip.x) < strip.hx && Math.abs(z - strip.z) < strip.hz;
}

export const SORTIES = [
  {
    id: 'delivery',
    name: 'DELIVERY RUN',
    number: 1,
    briefing: [
      'Take off from the coastal dirt strip and fly east up the valley.',
      'Hold the nose down until the speed passes 55 knots, then ease up.',
      'Thread the five glowing rings. Each ring chimes when you pass through it.',
      'Then put down on the short mountain strip before the fuel runs out.',
    ],
    hint: 'RINGS · LAND THE MOUNTAIN STRIP',
    hud(state, ctx) {
      if (ctx.ringIndex < 5) {
        const next = ctx.nextRing;
        const dist = next ? next.position.distanceTo(state.position) : 0;
        return `RING ${ctx.ringIndex + 1}/5 · ${dist.toFixed(0)} M TO NEXT`;
      }
      return 'RINGS CLEARED · LAND THE MOUNTAIN STRIP';
    },
    complete(ctx, state) {
      return ctx.ringIndex >= 5 && state.onGround && inStrip(STRIPS.mountain, state.position.x, state.position.z);
    },
  },
  {
    id: 'drop',
    name: 'CARGO DROP',
    number: 2,
    briefing: [
      'Fly from the coastal strip south across the bay to 150 metres or more.',
      'The loaded crate costs thrust and lift; dropping early makes the plane quicker.',
      'Release the crate with Space over the target raft. It tumbles on the water or the raft.',
      'Score is the crate distance to the bullseye; then land to finish the sortie.',
    ],
    hint: 'DROP THE CRATE ON THE RAFT',
    hud(state, ctx) {
      if (!ctx.crate.active) {
        const d = Math.hypot(state.position.x - RAFT.x, state.position.z - RAFT.z);
        const over = d < 330 && state.position.y >= 120;
        return over
          ? `DROP CUE · SPACE · ${d.toFixed(0)} M TO RAFT`
          : `FLY TO THE BAY · ${d.toFixed(0)} M TO RAFT`;
      }
      if (!ctx.crate.landed) return 'CRATE DOWN · WATCH IT LAND';
      const d = ctx.crate.distance;
      const onGround = state.onGround;
      return !onGround
        ? `CRATE ${d < 40 ? 'ON THE RAFT' : `${d.toFixed(0)} M OFF TARGET`} · LAND TO FINISH`
        : `CRATE ${d < 40 ? 'ON THE RAFT' : `${d.toFixed(0)} M OFF TARGET`}`;
    },
    complete(ctx, state) {
      return ctx.crate.landed && state.onGround;
    },
  },
  {
    id: 'shortfield',
    name: 'SHORT-FIELD CHALLENGE',
    number: 3,
    briefing: [
      'Take off from the mountain strip and cross the islands to the coastal strip.',
      'Hold the nose down until 55 knots, then ease up for the climb.',
      'Crosswinds gust and the approach is tight: a stabilized, flapped landing scores best.',
      'Land on the coastal dirt strip. Wind gusts bend the windsock and push you around.',
    ],
    hint: 'LAND ON THE COASTAL STRIP',
    hud(state, ctx) {
      const wind = Math.hypot(ctx.wind.x, ctx.wind.z);
      return `SHORT FIELD · WIND ${wind.toFixed(0)} KT · LAND THE COASTAL STRIP`;
    },
    complete(ctx, state) {
      return state.onGround && inStrip(STRIPS.coastal, state.position.x, state.position.z);
    },
  },
];

export function createSortie(index, world) {
  const def = SORTIES[index];
  let ringIndex = 0;
  let crate = {
    active: false,
    landed: false,
    position: new THREE.Vector3(0, -100, 0),
    quaternion: new THREE.Quaternion(),
    velocity: new THREE.Vector3(),
    angular: new THREE.Vector3(),
    distance: 0,
  };
  let started = false;
  let startTime = 0;
  let ringsHit = 0;
  let ringTight = 0;
  let drops = 0;
  let landingGrade = null;
  let wind = { x: 0, z: 0 };

  const ctx = {
    def,
    world,
    get ringIndex() { return ringIndex; },
    get crate() { return crate; },
    get started() { return started; },
    get startTime() { return startTime; },
    get landingGrade() { return landingGrade; },
    get ringsHit() { return ringsHit; },
    get drops() { return drops; },
    setWind(v) { wind.x = v.x; wind.z = v.z; },
    get wind() { return wind; },
    get nextRing() { return world.rings[ringIndex] ?? null; },
  };

  function reset(state, plane) {
    ringIndex = 0;
    for (const ring of world.rings) ring.active = false;
    crate.active = false;
    crate.landed = false;
    crate.position.set(0, -100, 0);
    crate.velocity.set(0, 0, 0);
    crate.angular.set(0, 0, 0);
    crate.distance = 0;
    started = true;
    startTime = performance.now() / 1000;
    landingGrade = null;
    ringsHit = 0;
    ringTight = 0;
    drops = 0;
    plane.crate.visible = false;
  }

  function canDrop(state) {
    if (def.id !== 'drop' || crate.active) return false;
    const d = Math.hypot(state.position.x - RAFT.x, state.position.z - RAFT.z);
    return d < 340 && state.position.y >= 120 && state.fuel > 5;
  }

  function drop(state, plane) {
    if (!canDrop(state)) return false;
    plane.dropCrate();
    crate.active = true;
    crate.landed = false;
    drops += 1;
    crate.position.set(
      state.position.x,
      state.position.y - 7,
      state.position.z - 4,
    );
    crate.quaternion.copy(state.quaternion);
    crate.velocity.set(state.velocity.x * 0.35, -1.5, state.velocity.z * 0.35);
    crate.angular.set(0.8, 1.4, 0.6);
    return true;
  }

  function updateCrate(dt) {
    if (!crate.active || crate.landed) return;
    crate.velocity.y -= 9.81 * dt;
    crate.velocity.multiplyScalar(1 - Math.min(0.9, 0.25 * dt));
    crate.position.addScaledVector(crate.velocity, dt);
    crate.angular.multiplyScalar(1 - Math.min(0.9, 1.2 * dt));
    const dq = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(crate.angular.x * dt, crate.angular.y * dt, crate.angular.z * dt),
    );
    crate.quaternion.multiply(dq);
    const distToRaft = Math.hypot(crate.position.x - RAFT.x, crate.position.z - RAFT.z);
    if (crate.position.y <= RAFT.deckY && distToRaft < 46) {
      crate.landed = true;
      crate.position.y = RAFT.deckY;
      crate.distance = distToRaft;
    } else if (crate.position.y <= SEA_LEVEL + 0.6) {
      crate.landed = true;
      crate.position.y = SEA_LEVEL + 0.6;
      crate.distance = distToRaft;
    }
  }

  function update(dt, state, events) {
    if (!started) return {};
    if (def.id === 'delivery') {
      const ring = world.rings[ringIndex];
      if (ring && ring.active) {
        ringTight += Math.max(0, ring.position.distanceTo(state.position) - 18);
        ringIndex += 1;
        ringsHit += 1;
      }
    }
    updateCrate(dt);
    const out = { ringIndex, crate };
    if (def.complete(ctx, state)) out.complete = true;
    if (state.crashed) out.failed = true;
    return out;
  }

  function debrief(state, events) {
    const elapsed = Math.max(0, performance.now() / 1000 - startTime);
    const grade = events.grade ?? state.touchdownGrade ?? '—';
    const ringScore = def.id === 'delivery'
      ? ringsHit * 100 + Math.max(0, 260 - ringTight)
      : 0;
    const crateScore = def.id === 'drop' ? Math.max(0, 1000 - crate.distance * 8) : 0;
    const landScore = grade === 'FLAIR' ? 300 : grade === 'SMOOTH' ? 200 : grade === 'HARD' ? 80 : 0;
    const fuelScore = state.fuel * 20;
    const hullScore = state.hull * 10;
    const timeScore = Math.max(0, 240 - elapsed);
    const score = Math.round(ringScore + crateScore + landScore + fuelScore + hullScore + timeScore);
    return {
      id: def.id,
      name: def.name,
      time: elapsed,
      fuel: state.fuel,
      hull: state.hull,
      grade: events.grade ?? null,
      ringsHit,
      ringTight,
      crateDistance: crate.distance,
      crateLanded: crate.landed,
      drops,
      trackOffset: state.touchdownOffset,
      scores: { ring: Math.round(ringScore), crate: Math.round(crateScore), landing: Math.round(landScore), fuel: Math.round(fuelScore), hull: Math.round(hullScore), time: Math.round(timeScore) },
      score: def.complete(ctx, state) ? score : 0,
      complete: def.complete(ctx, state),
      failed: state.crashed,
    };
  }

  return { def, ctx, reset, canDrop, drop, update, debrief, crate };
}