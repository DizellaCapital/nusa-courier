// The aircraft: a chunky low-poly bush plane built from primitives — cream fuselage,
// high wing with struts, big tundra wheels, a spinning prop with a blur disc, a glass
// canopy, the red "NUSA 7" decal, engine smoke and the drop crate with its chute.
// three.js arrives as the classic vendored script and exposes the global THREE.

function makeSmokeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(230,225,215,0.85)');
  g.addColorStop(0.5, 'rgba(190,185,175,0.45)');
  g.addColorStop(1, 'rgba(160,155,145,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function makeDecalTexture(text, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 512, 128);
  ctx.fillStyle = color;
  ctx.font = 'bold 92px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 70);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCrateTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#b98a54';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = '#5d3d22';
  ctx.lineWidth = 14;
  ctx.strokeRect(10, 10, 236, 236);
  ctx.beginPath();
  ctx.moveTo(10, 128);
  ctx.lineTo(246, 128);
  ctx.moveTo(128, 10);
  ctx.lineTo(128, 246);
  ctx.stroke();
  ctx.fillStyle = '#2e2a26';
  ctx.font = 'bold 54px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('NUSA', 128, 110);
  ctx.fillText('7', 128, 172);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createPlane(scene) {
  const group = new THREE.Group();
  group.name = 'nusa-courier';

  const cream = new THREE.MeshStandardMaterial({ color: 0xe8dfc8, roughness: 0.65, metalness: 0.05, flatShading: true });
  const teal = new THREE.MeshStandardMaterial({ color: 0x2f8f8a, roughness: 0.6, metalness: 0.05, flatShading: true });
  const red = new THREE.MeshStandardMaterial({ color: 0xc8452f, roughness: 0.6, flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2b2b30, roughness: 0.9, flatShading: true });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x9fd8e0,
    roughness: 0.08,
    metalness: 0.4,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
  });

  // fuselage: a fat cylinder with a pointed nose and a tail cone
  const body = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.55, 6.4, 12), cream);
  body.rotation.x = Math.PI / 2;
  body.position.z = 0.3;
  group.add(body);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(1.15, 3.2, 12), cream);
  nose.rotation.x = -Math.PI / 2;
  nose.position.z = -3.5;
  group.add(nose);
  const tailCone = new THREE.Mesh(new THREE.ConeGeometry(1.35, 2.6, 12), teal);
  tailCone.rotation.x = Math.PI / 2;
  tailCone.position.z = -5.4;
  group.add(tailCone);

  // cowling and engine
  const cowling = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.5, 1.8, 12), dark);
  cowling.rotation.x = Math.PI / 2;
  cowling.position.z = -4.15;
  group.add(cowling);
  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 1.1, 8), dark);
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0, 0.9, -4.9);
  group.add(exhaust);

  // canopy
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(1.65, 16, 12), glass);
  canopy.scale.set(0.86, 0.72, 1.75);
  canopy.position.set(0, 0.92, -0.55);
  group.add(canopy);

  // high wing with struts and a red trim spine
  const wing = new THREE.Mesh(new THREE.BoxGeometry(17.5, 0.42, 2.7), teal);
  wing.position.set(0, 0.62, 0.75);
  group.add(wing);
  const wingRoot = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.8, 3.0), cream);
  wingRoot.position.set(0, 0.4, 0.75);
  group.add(wingRoot);
  for (const side of [-1, 1]) {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.4, 0.5), dark);
    strut.position.set(side * 2.6, -0.55, 1.75);
    strut.rotation.x = -0.18;
    group.add(strut);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.35, 3.0), red);
    tip.position.set(side * 9.1, 0.66, 0.75);
    group.add(tip);
  }

  // trailing-edge flaps: hinged at the wing's back, they drop for the landing approach
  const flapL = new THREE.Group();
  flapL.position.set(-3.4, 0.42, -0.55);
  const flapLMesh = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.34, 2.6), teal);
  flapLMesh.geometry.translate(0, 0, -1.3);
  flapL.add(flapLMesh);
  group.add(flapL);
  const flapR = flapL.clone();
  flapR.position.x = 3.4;
  group.add(flapR);
  const flapTarget = { l: 0, r: 0 };

  // tail: stabilizer and fin
  const stab = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.4, 2.2), teal);
  stab.position.set(0, 1.25, -4.5);
  group.add(stab);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(1.0, 2.6, 2.6), red);
  fin.position.set(0, 2.15, -4.45);
  group.add(fin);
  const finCap = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2.2, 6), red);
  finCap.position.set(0, 3.5, -4.45);
  finCap.rotation.x = Math.PI;
  group.add(finCap);

  // propeller: hub, three blades and a blur disc
  const prop = new THREE.Group();
  prop.position.set(0, 1.02, -5.05);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.6, 1.2, 8), dark);
  hub.rotation.x = Math.PI / 2;
  prop.add(hub);
  for (let i = 0; i < 3; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.16, 0.7), cream);
    blade.position.x = 1.45;
    const pivot = new THREE.Group();
    pivot.rotation.z = (i / 3) * Math.PI * 2;
    pivot.add(blade);
    prop.add(pivot);
  }
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(3.1, 24),
    new THREE.MeshBasicMaterial({
      color: 0xdfe8e4,
      transparent: true,
      opacity: 0.1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  disc.position.z = 0.05;
  prop.add(disc);
  group.add(prop);

  // engine flame and nav lights: the aircraft reads as a machine, not a model
  const flame = new THREE.Mesh(
    new THREE.ConeGeometry(0.55, 2.6, 8),
    new THREE.MeshBasicMaterial({
      color: 0xffb060,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  flame.position.set(0, 1.02, -5.7);
  flame.rotation.x = Math.PI / 2;
  group.add(flame);

  const navMat = (color) => new THREE.MeshBasicMaterial({ color });
  const navRed = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 4), navMat(0xff4433));
  navRed.position.set(-9.1, 0.8, 0.75);
  const navGreen = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 4), navMat(0x44ff66));
  navGreen.position.set(9.1, 0.8, 0.75);
  const navWhite = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 4), navMat(0xffffff));
  navWhite.position.set(0, 1.25, -8.6);
  const strobes = [navRed, navGreen, navWhite];
  group.add(navRed, navGreen, navWhite);

  // tundra wheels and struts
  const wheelGeo = new THREE.CylinderGeometry(1.05, 1.05, 0.85, 14);
  const tire = new THREE.MeshStandardMaterial({ color: 0x23232a, roughness: 0.95 });
  const hubMat = new THREE.MeshStandardMaterial({ color: 0xb9b2a0, roughness: 0.5 });
  for (const side of [-1, 1]) {
    const wheel = new THREE.Mesh(wheelGeo, tire);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(side * 2.75, -1.55, 1.05);
    group.add(wheel);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.95, 10), hubMat);
    hub.rotation.z = Math.PI / 2;
    hub.position.set(side * 2.75, -1.55, 1.05);
    group.add(hub);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.6, 1.2), dark);
    leg.position.set(side * 2.35, -0.75, 1.35);
    group.add(leg);
  }
  const tailWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.6, 10), tire);
  tailWheel.rotation.z = Math.PI / 2;
  tailWheel.position.set(0, -1.35, -4.35);
  group.add(tailWheel);

  // NUSA 7 on both flanks
  const decalTex = makeDecalTexture('NUSA 7', '#c8452f');
  const decalMat = new THREE.MeshBasicMaterial({ map: decalTex, transparent: true, depthWrite: false });
  for (const side of [-1, 1]) {
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 1.35), decalMat);
    decal.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    decal.position.set(side * 1.18, 0.15, -0.4);
    group.add(decal);
  }

  // engine smoke sprites
  const smokeTex = makeSmokeTexture();
  const smoke = [];
  for (let i = 0; i < 10; i++) {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: smokeTex, transparent: true, opacity: 0, depthWrite: false }),
    );
    sprite.userData.life = 0;
    sprite.userData.max = 2.4;
    group.add(sprite);
    smoke.push(sprite);
  }
  let smokeCursor = 0;

  // the cargo crate with its chute
  const crate = new THREE.Group();
  const crateBox = new THREE.Mesh(
    new THREE.BoxGeometry(2.4, 2.2, 2.4),
    new THREE.MeshStandardMaterial({ map: makeCrateTexture(), roughness: 0.9 }),
  );
  crate.add(crateBox);
  const chute = new THREE.Mesh(
    new THREE.ConeGeometry(3.4, 4.6, 10, 1, true),
    new THREE.MeshStandardMaterial({
      color: 0xe0a33a,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      roughness: 1,
    }),
  );
  chute.position.y = -4.6;
  crate.add(chute);
  crate.visible = false;
  group.add(crate);

  const tmp = new THREE.Vector3();
  let wreck = null;

  function makeWreck() {
    const built = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.55, 6.4, 10), cream);
    body.rotation.x = Math.PI / 2;
    body.position.z = 0.3;
    built.add(body);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(17.5, 0.42, 2.7), teal);
    wing.position.set(0, 0.62, 0.75);
    built.add(wing);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(1.0, 2.6, 2.6), red);
    fin.position.set(0, 2.15, -4.45);
    built.add(fin);
    const stab = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.4, 2.2), teal);
    stab.position.set(0, 1.25, -4.5);
    built.add(stab);
    for (const side of [-1, 1]) {
      const wheel = new THREE.Mesh(wheelGeo, tire);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(side * 2.75, -1.55, 1.05);
      built.add(wheel);
    }
    const fire = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: smokeTex,
        color: 0xff8a3a,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    fire.scale.setScalar(5);
    built.add(fire);
    const smokes = [];
    for (let i = 0; i < 12; i++) {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: smokeTex, transparent: true, opacity: 0.55, depthWrite: false }),
      );
      s.position.set((Math.random() - 0.5) * 8, Math.random() * 4, (Math.random() - 0.5) * 6);
      s.scale.setScalar(2 + Math.random() * 4);
      built.add(s);
      smokes.push(s);
    }
    return { group: built, fire, smokes, t: 0 };
  }

  function spawn(position, headingY) {
    group.position.copy(position);
    group.rotation.set(0, headingY, 0);
    group.quaternion.setFromEuler(new THREE.Euler(0, headingY, 0));
    crate.visible = false;
    flame.material.opacity = 0;
    flapL.rotation.x = 0;
    flapR.rotation.x = 0;
    if (wreck) {
      if (scene) scene.remove(wreck.group);
      wreck = null;
    }
    for (const s of smoke) {
      s.visible = false;
      s.material.opacity = 0;
    }
  }

  function dropCrate() {
    crate.visible = true;
    crate.position.set(0, -6.5, -3.2);
    crate.rotation.set(0, 0, 0);
  }

  function explode(sceneArg) {
    if (wreck) return;
    const host = sceneArg || scene;
    wreck = makeWreck();
    wreck.group.position.copy(group.position);
    wreck.group.quaternion.copy(group.quaternion);
    if (host) host.add(wreck.group);
    group.visible = false;
  }

  function update(dt, thrust, damage, airSpeed, flaps, engineOut) {
    prop.rotation.z += dt * (8 + thrust * 55);
    disc.material.opacity = Math.min(0.5, 0.06 + thrust * 0.42);

    const flameOn = thrust > 0.12 && !engineOut;
    flame.visible = flameOn;
    if (flameOn) {
      const s = 0.7 + thrust * 1.5;
      flame.scale.set(s, s * (1.1 + thrust * 1.4), s);
      flame.material.opacity = 0.55 + thrust * 0.35;
    }

    const blink = (Math.sin(performance.now() * 0.006) > 0.55) ? 1 : 0;
    for (const s of strobes) s.visible = blink > 0.5 && thrust > 0.1;

    const flapGoal = flaps ? -0.55 : 0;
    const flapK = 1 - Math.exp(-4 * dt);
    flapL.rotation.x += (flapGoal - flapL.rotation.x) * flapK;
    flapR.rotation.x += (flapGoal - flapR.rotation.x) * flapK;

    const smoking = damage < 72 && thrust > 0.22;
    if (smoking) {
      for (let i = 0; i < 10; i++) {
        const s = smoke[i];
        if (s.userData.life <= 0) {
          s.userData.life = 0.35 + Math.random() * 0.5;
          s.userData.max = s.userData.life;
          tmp.set(0, 0.7 + Math.random() * 0.6, -3.6 - Math.random() * 1.2).applyQuaternion(group.quaternion).add(group.position);
          s.position.copy(tmp);
          s.scale.setScalar(1.2 + Math.random());
        }
        s.userData.life -= dt;
        if (s.userData.life <= 0) {
          s.visible = false;
          s.material.opacity = 0;
          continue;
        }
        const t = 1 - s.userData.life / s.userData.max;
        s.position.z -= dt * (2.2 + thrust * 6);
        s.position.y += Math.sin(performance.now() * 0.001 + i) * dt * 0.6;
        s.scale.setScalar(1.4 + t * 5);
        s.material.opacity = (1 - t) * 0.42 * (1 - damage / 100);
        s.visible = true;
      }
    } else {
      for (const s of smoke) {
        s.visible = false;
        s.material.opacity = 0;
      }
    }

    if (wreck) {
      wreck.t += dt;
      wreck.group.position.y -= dt * 1.4;
      wreck.group.rotation.y += dt * 0.35;
      wreck.fire.material.opacity = Math.max(0, 0.9 * (1 - wreck.t / 2.2));
      wreck.fire.scale.setScalar(4 + wreck.t * 1.6);
      for (const s of wreck.smokes) {
        s.position.y += dt * (1.5 + Math.random());
        s.material.opacity = Math.max(0, 0.55 * (1 - wreck.t / 4));
      }
      if (wreck.t > 4.5 && scene) scene.remove(wreck.group);
      wreck = null;
    }
    void airSpeed;
  }

  return { group, prop, crate, explode, spawn, dropCrate, update, smoke };
}