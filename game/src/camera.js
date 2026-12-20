// The camera: a world-up chase behind and above the plane with a fast, non-fighting
// lag, a cockpit view bolted to the airframe, and a slow cinematic orbit. Mouse drag
// orbits the chase camera; the plane never rolls the camera against the player and
// the rig never drops under the terrain.
// three.js arrives as the classic vendored script and exposes the global THREE.
import { forwardOf, upOf, rightOf } from './physics.js';

export function createCameraRig(camera, world) {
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
  let shake = 0;

  function setMode(next) {
    if (next === mode) return;
    mode = next;
    initialized = false;
  }

  function setShake(value) {
    shake = Math.max(0, Math.min(1.5, value));
  }

  function update(dt, state, mouseDelta, elapsed) {
    forwardOf(state, fwd);
    upOf(state, up);
    rightOf(state, right);

    if (mode === 'chase') {
      yawOffset -= mouseDelta.dx * 0.0035;
      pitchOffset -= mouseDelta.dy * 0.0035;
      yawOffset = Math.max(-1.2, Math.min(1.2, yawOffset));
      pitchOffset = Math.max(-0.7, Math.min(0.7, pitchOffset));
      // A world-up offset behind the aircraft: bank follows as a small lateral shift, never as camera roll.
      offset.copy(fwd).multiplyScalar(-11.5).addScaledVector(up, 4.4).addScaledVector(right, Math.sin(state.bank) * 2.4);
      offset.x += Math.sin(yawOffset) * 7;
      offset.z -= Math.cos(yawOffset) * 7;
      offset.y += Math.sin(pitchOffset) * 3.2;
      desiredPos.copy(state.position).add(offset);
      desiredLook.copy(state.position).addScaledVector(fwd, 22).addScaledVector(up, 2.0);
      const groundY = world.heightAt(desiredPos.x, desiredPos.z);
      if (desiredPos.y < groundY + 2.5) desiredPos.y = groundY + 2.5;
    } else if (mode === 'cockpit') {
      desiredPos.copy(state.position).addScaledVector(up, 1.35).addScaledVector(fwd, 2.4);
      desiredLook.copy(desiredPos).addScaledVector(fwd, 80).addScaledVector(up, 1.5);
    } else if (mode === 'cine') {
      desiredPos.copy(state.position).addScaledVector(fwd, -26).addScaledVector(up, 11).addScaledVector(right, -18);
      desiredLook.copy(state.position);
    } else if (mode === 'dropcam') {
      // high and behind, looking down at the drop zone: plane, crate and raft in one frame
      desiredPos.copy(state.position).addScaledVector(up, 120).addScaledVector(fwd, -150);
      desiredLook.copy(state.position).addScaledVector(fwd, 40).addScaledVector(up, -140);
    } else {
      spherical.radius = 17 + Math.sin(elapsed * 0.4) * 1.5;
      spherical.phi = 1.25;
      spherical.theta = elapsed * 0.12;
      offset.setFromSpherical(spherical).applyQuaternion(state.quaternion);
      desiredPos.copy(state.position).add(offset);
      desiredLook.copy(state.position);
    }

    shake *= Math.exp(-4 * dt);
    if (shake > 0.01) {
      const j = shake * 1.8;
      desiredPos.x += Math.sin(elapsed * 71) * j;
      desiredPos.y += Math.cos(elapsed * 83) * j;
      desiredLook.x += Math.sin(elapsed * 67 + 1) * j * 0.6;
      desiredLook.y += Math.cos(elapsed * 79) * j * 0.6;
    }

    if (!initialized) {
      smoothPos.copy(desiredPos);
      smoothLook.copy(desiredLook);
      initialized = true;
    }
    const positionK = 1 - Math.exp(-(mode === 'cockpit' ? 40 : mode === 'chase' ? 14 : 6) * dt);
    const lookK = 1 - Math.exp(-(mode === 'cockpit' ? 40 : 6) * dt);
    smoothPos.lerp(desiredPos, positionK);
    smoothLook.lerp(desiredLook, lookK);

    // A little speed blur in the lens, held back for precise approaches.
    const targetFov = mode === 'cockpit' ? 60 : mode === 'dropcam' ? 70 : Math.min(74, 62 + state.airSpeed * 0.16);
    camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-3 * dt));
    camera.updateProjectionMatrix();

    if (mode === 'cockpit') {
      camera.position.copy(smoothPos);
      camera.quaternion.copy(state.quaternion);
    } else {
      camera.position.copy(smoothPos);
      camera.lookAt(smoothLook);
    }
  }

  return { update, setMode, setShake, get mode() { return mode; } };
}