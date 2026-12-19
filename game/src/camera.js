// The camera: chase behind and above the plane with a fast, non-fighting lag,
// a cockpit view bolted to the airframe, and a slow cinematic orbit. Mouse drag
// orbits the chase camera; the plane never moves the camera against the player.
// three.js arrives as the classic vendored script and exposes the global THREE.
import { forwardOf, upOf, rightOf } from './physics.js';

export function createCameraRig(camera) {
  let mode = 'chase';
  let yawOffset = 0;
  let pitchOffset = 0;
  let initialized = false;
  const smoothPos = new THREE.Vector3();
  const smoothLook = new THREE.Vector3();
  const desiredPos = new THREE.Vector3();
  const desiredLook = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const up = new THREE.Vector3();
  const right = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const spherical = new THREE.Spherical(11, 1.12, 0);

  function setMode(next) {
    if (next === mode) return;
    mode = next;
    initialized = false;
  }

  function update(dt, state, mouseDelta, elapsed) {
    forwardOf(state, fwd);
    upOf(state, up);
    rightOf(state, right);

    if (mode === 'chase') {
      yawOffset -= mouseDelta.dx * 0.004;
      pitchOffset -= mouseDelta.dy * 0.004;
      yawOffset = Math.max(-1.2, Math.min(1.2, yawOffset));
      pitchOffset = Math.max(-0.7, Math.min(0.7, pitchOffset));
      spherical.radius = 11.5;
      spherical.phi = 1.12 - pitchOffset * 0.35;
      spherical.theta = yawOffset;
      offset.setFromSpherical(spherical).applyQuaternion(state.quaternion);
      desiredPos.copy(state.position).add(offset);
      desiredLook.copy(state.position).addScaledVector(fwd, 20).addScaledVector(up, 1.2);
    } else if (mode === 'cockpit') {
      desiredPos.copy(state.position).addScaledVector(up, 1.35).addScaledVector(fwd, 2.4);
      desiredLook.copy(desiredPos).addScaledVector(fwd, 60).addScaledVector(up, 1.5);
    } else if (mode === 'cine') {
      desiredPos.copy(state.position).add(new THREE.Vector3(-18, 11, -26).applyQuaternion(state.quaternion));
      desiredLook.copy(state.position);
    } else {
      spherical.radius = 17 + Math.sin(elapsed * 0.4) * 1.5;
      spherical.phi = 1.25;
      spherical.theta = elapsed * 0.12;
      offset.setFromSpherical(spherical).applyQuaternion(state.quaternion);
      desiredPos.copy(state.position).add(offset);
      desiredLook.copy(state.position);
    }

    if (!initialized) {
      smoothPos.copy(desiredPos);
      smoothLook.copy(desiredLook);
      initialized = true;
    }
    const positionK = 1 - Math.exp(-(mode === 'cockpit' ? 40 : 7) * dt);
    const lookK = 1 - Math.exp(-(mode === 'cockpit' ? 40 : 9) * dt);
    smoothPos.lerp(desiredPos, positionK);
    smoothLook.lerp(desiredLook, lookK);

    if (mode === 'cockpit') {
      camera.position.copy(smoothPos);
      camera.quaternion.copy(state.quaternion);
    } else {
      camera.position.copy(smoothPos);
      camera.lookAt(smoothLook);
    }
  }

  return { update, setMode, get mode() { return mode; } };
}