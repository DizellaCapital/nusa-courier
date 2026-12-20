// The flight model: arcade-honest forces, ground handling, wind, fuel and damage,
// and the landing grade read from the vertical speed, bank and track at touchdown.
// three.js arrives as the classic vendored script and exposes the global THREE.

export const PHYS = {
  gravity: 9.81,
  maxThrust: 34,
  dragParasite: 0.0062,
  cruiseSpeed: 58,
  liftRefSpeed: 27,
  stallSpeed: 26,
  maxSpeed: 88,
  fuelBurnFull: 0.00115, // per second at full throttle: about 14 minutes
  fuelBurnIdle: 0.00032,
  flapLift: 0.22, // extra lift with the flaps out
  flapDrag: 0.35, // extra drag with the flaps out
  cargoThrust: 0.93, // a loaded crate weighs the plane down
  cargoDrag: 0.06,
  cargoLift: 0.95,
  groundEffect: 0.3, // cushion within a few metres of the ground
  damageThrust: { healthy: 1, hurt: 0.94, bad: 0.82 },
};

export function createState(position, headingY) {
  return {
    position: position.clone(),
    quaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, headingY, 0)),
    velocity: new THREE.Vector3(),
    throttle: 0.35,
    fuel: 100,
    hull: 100,
    onGround: true,
    touchdownVs: 0,
    touchdownOffset: 0,
    touchdownGrade: null,
    engineOut: false,
    crashed: false,
    crashedAt: 0,
    groundSpeed: 0,
    bank: 0,
    pitch: 0,
    airSpeed: 0,
  };
}

export function forwardOf(state, target = new THREE.Vector3()) {
  return target.set(0, 0, -1).applyQuaternion(state.quaternion);
}

export function upOf(state, target = new THREE.Vector3()) {
  return target.set(0, 1, 0).applyQuaternion(state.quaternion);
}

export function rightOf(state, target = new THREE.Vector3()) {
  return target.set(1, 0, 0).applyQuaternion(state.quaternion);
}

/** attitude: the body pitch and bank in radians, from the quaternion. */
export function attitude(state) {
  const forward = forwardOf(state);
  const up = upOf(state);
  return {
    pitch: Math.asin(THREE.MathUtils.clamp(forward.y, -1, 1)),
    bank: Math.atan2(rightOf(state).y, up.y),
  };
}

/**
 * updateFlight: integrate one step. `input` carries pitch/roll/yaw in [-1, 1]
 * (pitch up = W, roll right = D, yaw left = Q), throttleUp/throttleDown, brakes,
 * flaps and drop as booleans. Returns events for the caller: crashed, landed,
 * grade, engineOut, groundDamage, recovered, trackOffset.
 */
export function updateFlight(state, input, dt, world, plane) {
  const events = { crashed: false, landed: false, grade: null, engineOut: state.engineOut, recovered: false };
  const forward = forwardOf(state);
  const up = upOf(state);
  const right = rightOf(state);
  const speed = state.velocity.length();
  state.airSpeed = speed;

  const loaded = plane.crate.parent === plane.group;
  const flaps = Boolean(input.flaps);
  const damageFactor = state.hull <= 0
    ? 0
    : state.hull > 70 ? PHYS.damageThrust.healthy
      : state.hull > 35 ? PHYS.damageThrust.hurt
        : PHYS.damageThrust.bad;

  // ---- rotation: body rates, crisp at every speed
  let pitchRate = input.pitch * 1.15;
  const rollRate = -input.roll * 1.9;
  const yawRate = -input.yaw * 0.55;

  // ---- landing flare: near the ground, a sinking plane asks for a little nose-up
  const groundY = world.heightAt(state.position.x, state.position.z);
  const clearance = state.position.y - groundY;
  const flare = !state.onGround
    && clearance < 16
    && clearance > 0
    && speed > PHYS.stallSpeed * 1.12
    && forward.y < 0.12
    && state.velocity.y < 7
    ? 0.45
    : 0;
  pitchRate += flare;

  // a real stall drops the nose; only below the stall speed, never on the ground
  if (!state.onGround && speed < PHYS.stallSpeed * 0.98) pitchRate -= 0.9;

  const qPitch = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitchRate * dt, 0, 0, 'XYZ'));
  const qRoll = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rollRate * dt, 'XYZ'));
  const qYaw = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yawRate * dt, 0, 'XYZ'));
  state.quaternion.multiply(qPitch).multiply(qRoll).multiply(qYaw);
  const att = attitude(state);
  state.pitch = att.pitch;
  state.bank = att.bank;

  // ---- throttle and fuel
  if (input.throttleUp) state.throttle = Math.min(1, state.throttle + dt * 1.4);
  if (input.throttleDown) state.throttle = Math.max(0, state.throttle - dt * 1.4);
  const burn = PHYS.fuelBurnIdle + (state.throttle - PHYS.fuelBurnIdle / PHYS.fuelBurnFull) * PHYS.fuelBurnFull;
  state.fuel = Math.max(0, state.fuel - burn * dt);
  if (state.fuel <= 0 && !state.engineOut) {
    state.engineOut = true;
    events.engineOut = true;
  }

  // ---- ground reference before the forces
  const targetY = groundY + 0.95;

  // ---- auto-rotation for takeoff, so the strip cannot be refused
  if (state.onGround && state.velocity.dot(forward) > 22 && state.throttle > 0.8 && state.position.y < groundY + 3 && state.pitch < 0.45) {
    const qAuto = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.9 * dt, 0, 0, 'XYZ'));
    state.quaternion.multiply(qAuto);
  }

  // ---- forces: thrust, lift, drag, gravity, wind
  const speedRatio = THREE.MathUtils.clamp(speed / PHYS.liftRefSpeed, 0, 1.7);
  let lift = PHYS.gravity * speedRatio * speedRatio;
  lift = Math.min(lift, PHYS.gravity * 1.45);
  lift *= 1 + THREE.MathUtils.clamp(forward.y, -0.5, 0.6) * 0.7;
  if (speed < PHYS.stallSpeed) lift *= 0.25;
  if (flaps) lift *= 1 + PHYS.flapLift;
  if (loaded) lift *= PHYS.cargoLift;
  if (!state.onGround && clearance < 4) lift *= 1 + PHYS.groundEffect * (1 - clearance / 4);
  const drag = (PHYS.dragParasite * speed * speed + 0.00002 * lift * lift / Math.max(speed, 8))
    * (1 + (flaps ? PHYS.flapDrag : 0) + (loaded ? PHYS.cargoDrag : 0));
  const thrust = (state.engineOut ? 0 : state.throttle * PHYS.maxThrust) * damageFactor * (loaded ? PHYS.cargoThrust : 1);
  const windForce = world.wind.clone().multiplyScalar(0.32);
  const accel = forward.clone().multiplyScalar(thrust - drag)
    .addScaledVector(up, lift)
    .add(windForce);
  accel.y -= PHYS.gravity;
  state.velocity.addScaledVector(accel, dt);
  state.velocity.clampLength(0, PHYS.maxSpeed);
  state.position.addScaledVector(state.velocity, dt);

  // ---- ground contact and handling
  if (state.onGround) {
    if (state.velocity.y > 0.2) {
      state.onGround = false; // lifting off
    } else {
      state.position.y = targetY;
      state.velocity.y = 0;
      const gs = state.velocity.dot(forward);
      state.groundSpeed = gs;
      // rolling resistance and brakes, as deceleration along the ground track
      const resistance = Math.sign(gs) * Math.min(Math.abs(gs), 1.1 * dt);
      state.velocity.addScaledVector(forward, -resistance);
      if (input.brakes) {
        const brake = Math.sign(gs) * Math.min(Math.abs(gs), 9 * dt);
        state.velocity.addScaledVector(forward, -brake);
      }
      const lat = state.velocity.dot(right);
      if (Math.abs(lat) > 1.5) {
        state.velocity.addScaledVector(right, -Math.sign(lat) * Math.min(Math.abs(lat), 3 * dt));
      }
      if (Math.abs(gs) > 3 && !input.brakes) {
        const steer = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -input.yaw * 1.1 * dt, 0));
        state.quaternion.multiply(steer);
      }
      if (Math.abs(gs) < 0.5 && Math.abs(state.velocity.dot(right)) < 0.5) {
        state.velocity.multiplyScalar(1 - 4 * dt);
      }
      if (state.hull <= 0) {
        state.crashed = true;
        events.crashed = true;
      }
    }
  } else if (state.position.y <= targetY) {
    // The first frame of contact: this is the touchdown.
    state.onGround = true;
    state.touchdownVs = state.velocity.y;
    state.touchdownOffset = state.velocity.dot(right);
    const bankRad = Math.abs(att.bank);
    const vs = Math.abs(state.touchdownVs);
    const track = Math.abs(state.touchdownOffset);
    let grade = 'SMOOTH';
    if (vs > 4 || state.velocity.length() > 72 || track > 26) grade = 'CRASH';
    else if (vs > 1.5) grade = 'HARD';
    else if (vs > 0.35) grade = 'SMOOTH';
    else grade = 'FLAIR';
    if (bankRad > 0.3 && vs <= 4) {
      grade = 'GEAR';
      state.hull = Math.max(0, state.hull - 30);
      events.groundDamage = 30;
      events.recovered = state.hull > 0;
    }
    if (grade === 'CRASH') {
      // a hard arrival is damage first and a loss only when the hull is already spent
      state.hull = Math.max(0, state.hull - 45);
      events.groundDamage = 45;
      if (state.hull <= 0) {
        events.crashed = true;
        events.grade = 'CRASH';
        state.crashed = true;
        state.crashedAt = performance.now() / 1000;
        return events;
      }
      grade = 'HARD';
      events.recovered = true;
    }
    events.landed = true;
    events.grade = grade;
    state.touchdownGrade = grade;
    state.position.y = targetY;
    state.velocity.y = Math.min(0, state.velocity.y) * 0.15;
  } else if (state.position.y < targetY - 1.0 && speed > 12) {
    // a terrain strike while airborne and low
    const damage = Math.min(70, 6 + speed * 0.8);
    state.hull = Math.max(0, state.hull - damage);
    events.groundDamage = damage;
    events.recovered = state.hull > 0;
    if (state.hull <= 0) {
      state.crashed = true;
      events.crashed = true;
      events.grade = 'CRASH';
      state.crashedAt = performance.now() / 1000;
    }
  }

  // ---- prop and engine smoke
  plane.update(dt, state.throttle, state.hull, speed, flaps, state.engineOut);

  return events;
}

/** gradeText: a human landing grade for the debrief. */
export function gradeText(grade) {
  if (!grade) return '—';
  return {
    FLAIR: 'FLAIR — perfect',
    SMOOTH: 'SMOOTH TOUCHDOWN',
    HARD: 'HARD LANDING',
    GEAR: 'GEAR COLLAPSE',
    CRASH: 'CRASH',
  }[grade] ?? grade;
}