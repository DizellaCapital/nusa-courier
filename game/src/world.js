// The world: a heightfield archipelago at dusk — ocean, one big volcano, a coastal
// island with a dirt strip, a mountain plateau with a short mountain strip, pines,
// five glowing rings up the valley, a target raft in the bay, a windsock and a hut.
// three.js arrives as the classic vendored script and exposes the global THREE.

import { fbm, valueNoise2D, mulberry32, clamp } from './random.js';

export const SEA_LEVEL = -4;

// Volcano center (380, 0), mountain plateau (580, 0), coastal island (-330, 0).
const ISLANDS = [
  [380, 0, 210, 340], // the big volcano
  [580, 0, 140, 265], // the eastern plateau, flat enough for the mountain strip
  [-330, 0, 145, 46], // the coastal island the courier lives on
  [120, 235, 75, 34], // bay island
  [-170, 255, 85, 40], // south-west island
  [275, -270, 95, 48], // north island
  [-255, -250, 75, 32], // north-west island
  [445, 320, 85, 38], // east bay island
  [40, -380, 110, 55], // far north island
  [740, -180, 100, 60], // far east island
  [0, 560, 130, 44], // far south island
];

function hill(x, z, cx, cz, radius, height) {
  const d = Math.hypot(x - cx, z - cz);
  if (d >= radius) return 0;
  const t = 1 - d / radius;
  const w = t * t * (3 - 2 * t);
  return height * w;
}

/** heightAt: the terrain surface height at a world position, in metres. */
export function heightAt(x, z) {
  const noise = valueNoise2D(90210);
  let h = 0;
  for (const [cx, cz, radius, height] of ISLANDS) h = Math.max(h, hill(x, z, cx, cz, radius, height));

  // The volcano's crater: a bowl inside the rim, a steep skirt outside it.
  const vd = Math.hypot(x - 380, z);
  if (vd < 215) {
    let v;
    if (vd < 78) v = 336 - 272 * (1 - vd / 78);
    else v = 336 * (1 - (vd - 78) / 137);
    h = Math.max(h, v);
  }

  // Rolling country between the islands, stronger near land than out at sea.
  const land = Math.max(
    hill(x, z, -330, 0, 145, 1),
    hill(x, z, 380, 0, 215, 1),
    hill(x, z, 580, 0, 140, 1),
    hill(x, z, 120, 235, 75, 1),
  );
  const roll = (fbm(noise, x * 0.0065, z * 0.0065, 4) - 0.45) * 26 * (0.25 + 0.75 * land);
  h += Math.max(-2, roll);

  // Two flat strips: the coastal dirt runway and the short mountain strip.
  const coastal = flatten(x, z, -280, 0, 55, 130, 0, 20);
  if (coastal !== null) h = coastal;
  const mountain = flatten(x, z, 580, 0, 40, 100, 240, 18);
  if (mountain !== null) h = mountain;
  return h;
}

/** flatten: blend the terrain toward a level strip, null when the point is outside. */
function flatten(x, z, cx, cz, halfX, halfZ, level, blend) {
  const dx = Math.abs(x - cx) - halfX;
  const dz = Math.abs(z - cz) - halfZ;
  const d = Math.max(dx, dz);
  if (d <= -blend) return level;
  if (d >= 0) return null;
  const t = 1 - (d + blend) / blend;
  const w = t * t * (3 - 2 * t);
  const base = heightAtRaw(x, z);
  return level + (base - level) * (1 - w);
}

// heightAt calls flatten, which needs the raw hills; hoist the raw computation.
function heightAtRaw(x, z) {
  const noise = valueNoise2D(90210);
  let h = 0;
  for (const [cx, cz, radius, height] of ISLANDS) h = Math.max(h, hill(x, z, cx, cz, radius, height));
  const vd = Math.hypot(x - 380, z);
  if (vd < 215) {
    const v = vd < 78 ? 336 - 272 * (1 - vd / 78) : 336 * (1 - (vd - 78) / 137);
    h = Math.max(h, v);
  }
  const land = Math.max(
    hill(x, z, -330, 0, 145, 1),
    hill(x, z, 380, 0, 215, 1),
    hill(x, z, 580, 0, 140, 1),
    hill(x, z, 120, 235, 75, 1),
  );
  const roll = (fbm(noise, x * 0.0065, z * 0.0065, 4) - 0.45) * 26 * (0.25 + 0.75 * land);
  h += Math.max(-2, roll);
  return h;
}

function makeGlowTexture(color) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0, color);
  g.addColorStop(0.25, color.replace('1)', '0.55)'));
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeNumberTexture(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  ctx.fillStyle = 'rgba(240,235,215,0.95)';
  ctx.font = 'bold 190px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 140);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeDecalTexture(text, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 512, 128);
  ctx.fillStyle = color;
  ctx.font = 'bold 84px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 70);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createWorld(scene) {
  const noise = valueNoise2D(4242);
  const random = mulberry32(777);

  scene.fog = new THREE.Fog(0x4a3a55, 380, 1900);

  // ---- sky: an inverted sphere with a dusk gradient and a low sun
  const skyGeo = new THREE.SphereGeometry(2400, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x141633) },
      midColor: { value: new THREE.Color(0x6b3f5e) },
      horizonColor: { value: new THREE.Color(0xff9a4d) },
      belowColor: { value: new THREE.Color(0x1a1424) },
    },
    vertexShader: `
      varying vec3 vPos;
      void main() {
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      uniform vec3 belowColor;
      varying vec3 vPos;
      void main() {
        float h = normalize(vPos).y;
        vec3 col = h > 0.0
          ? mix(horizonColor, midColor, smoothstep(0.0, 0.35, h))
          : mix(horizonColor, belowColor, smoothstep(0.0, -0.4, h));
        col = mix(col, topColor, smoothstep(0.25, 0.9, h));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.frustumCulled = false;
  scene.add(sky);

  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(70, 20, 14),
    new THREE.MeshBasicMaterial({ color: 0xffd9a6, fog: false }),
  );
  sun.position.set(1750, 330, 950);
  scene.add(sun);

  const sunGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: makeGlowTexture('rgba(255,190,120,1)'),
      color: 0xffb060,
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  sunGlow.position.copy(sun.position);
  sunGlow.scale.setScalar(900);
  scene.add(sunGlow);

  const sunLight = new THREE.DirectionalLight(0xffb37a, 1.4);
  sunLight.position.set(1400, 900, 700);
  scene.add(sunLight);
  scene.add(new THREE.HemisphereLight(0x7a6aa8, 0x2a3a3a, 0.7));
  scene.add(new THREE.AmbientLight(0x3a4466, 0.35));

  // ---- ocean: one big plane, teal, with a slow emissive pulse and a sun glint
  const oceanGeo = new THREE.PlaneGeometry(4000, 4000, 1, 1);
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMat = new THREE.MeshPhongMaterial({
    color: 0x1c6f72,
    emissive: 0x0a3a3c,
    specular: 0x99cccc,
    shininess: 140,
  });
  const ocean = new THREE.Mesh(oceanGeo, oceanMat);
  ocean.position.y = SEA_LEVEL - 1.4;
  scene.add(ocean);

  const glint = new THREE.Mesh(
    new THREE.PlaneGeometry(700, 260),
    new THREE.MeshBasicMaterial({
      color: 0xffc890,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  glint.rotation.x = -Math.PI / 2;
  glint.position.set(1250, SEA_LEVEL + 0.4, 800);
  scene.add(glint);

  // ---- terrain: one flat-shaded heightfield, vertex-coloured sand / green / rock
  const SIZE = 1900;
  const SEG = 210;
  const terrainGeo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  terrainGeo.rotateX(-Math.PI / 2);
  const pos = terrainGeo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  const sand = new THREE.Color(0xcdb98d);
  const grass = new THREE.Color(0x577a45);
  const deep = new THREE.Color(0x3f6b42);
  const rock = new THREE.Color(0x6d6660);
  const darkRock = new THREE.Color(0x46413f);
  const dirt = new THREE.Color(0x9a7f5c);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = heightAt(x, z);
    pos.setY(i, y);
    const n = noise(x * 0.05, z * 0.05);
    if (y < 0.4) c.copy(sand).lerp(dirt, n * 0.4);
    else if (y < 14) c.copy(grass).lerp(sand, clamp(1 - y / 14, 0, 1) * 0.85);
    else if (y < 70) c.copy(grass).lerp(deep, clamp((y - 14) / 56, 0, 1) * 0.65);
    else if (y < 170) c.copy(rock).lerp(darkRock, clamp((y - 70) / 100, 0, 1) * 0.8);
    else c.copy(darkRock);
    c.offsetHSL((n - 0.5) * 0.03, 0, (n - 0.5) * 0.07);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();
  const terrain = new THREE.Mesh(
    terrainGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1, metalness: 0 }),
  );
  scene.add(terrain);

  // ---- trees: instanced palms and pines, only where there is ground and no strip
  const treeSpots = [];
  for (let i = 0; i < 2600; i++) {
    const x = (random() - 0.5) * 1800;
    const z = (random() - 0.5) * 1800;
    const y = heightAt(x, z);
    if (y < 2.5 || y > 150) continue;
    const onCoastal = x > -430 && x < -130 && Math.abs(z) < 175;
    const onMountain = x > 500 && x < 670 && Math.abs(z) < 130;
    if (onCoastal || onMountain) continue;
    if (y < 9 && Math.abs(z) < 260) continue; // keep the valley approach clear
    treeSpots.push({ x, y, z, s: 0.65 + random() * 1.05, pine: random() < 0.62 });
  }
  const trunkGeo = new THREE.CylinderGeometry(0.28, 0.45, 1.6, 5);
  trunkGeo.translate(0, 0.8, 0);
  const canopyGeo = new THREE.ConeGeometry(1.7, 4.2, 6);
  canopyGeo.translate(0, 2.6, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 1 }), treeSpots.length);
  const canopies = new THREE.InstancedMesh(canopyGeo, new THREE.MeshStandardMaterial({ color: 0x2f5a33, roughness: 1 }), treeSpots.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const col = new THREE.Color();
  treeSpots.forEach((spot, i) => {
    p.set(spot.x, spot.y, spot.z);
    q.identity();
    s.set(spot.s, spot.s * (spot.pine ? 1.15 : 0.9), spot.s);
    m.compose(p, q, s);
    trunks.setMatrixAt(i, m);
    canopies.setMatrixAt(i, m);
    const green = new THREE.Color().setHSL(0.27 + random() * 0.05, 0.38, 0.24 + random() * 0.1);
    canopies.setColorAt(i, green);
  });
  trunks.count = treeSpots.length;
  canopies.count = treeSpots.length;
  scene.add(trunks, canopies);

  // ---- rings up the valley, each facing the direction of the course
  const ringSpecs = [
    [-170, 0, 0],
    [-95, 26, 6],
    [-10, 62, -14],
    [85, 108, -26],
    [180, 148, -40],
  ];
  const ringGlowTex = makeGlowTexture('rgba(120,255,210,1)');
  const rings = ringSpecs.map(([x, y, z], i) => {
    const mesh = new THREE.Mesh(
      new THREE.TorusGeometry(31, 1.7, 10, 56),
      new THREE.MeshBasicMaterial({
        color: 0x8dffd6,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const next = ringSpecs[i + 1] ?? [x + 40, y + 30, z - 20];
    const dir = new THREE.Vector3(next[0] - x, next[1] - y, next[2] - z).normalize();
    mesh.position.set(x, y, z);
    mesh.lookAt(x + dir.x, y + dir.y, z + dir.z);
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: ringGlowTex,
        color: 0x66ffcc,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    glow.position.copy(mesh.position);
    glow.scale.setScalar(190);
    scene.add(mesh, glow);
    return { mesh, glow, position: new THREE.Vector3(x, y, z), active: false, index: i };
  });

  // ---- the target raft in the bay, with a bullseye and a flag
  const raft = new THREE.Group();
  for (let i = -1; i <= 1; i++) {
    const log = new THREE.Mesh(
      new THREE.CylinderGeometry(1.5, 1.8, 12, 8),
      new THREE.MeshStandardMaterial({ color: 0x6b4a2e, roughness: 1 }),
    );
    log.rotation.z = Math.PI / 2;
    log.position.set(i * 8, 1.4, 0);
    raft.add(log);
  }
  const raftHull = new THREE.Mesh(
    new THREE.BoxGeometry(30, 1.6, 10),
    new THREE.MeshStandardMaterial({ color: 0x8a5a3a, roughness: 1 }),
  );
  raftHull.position.y = 0.6;
  raft.add(raftHull);
  const bullseye = new THREE.Mesh(
    new THREE.PlaneGeometry(26, 26),
    new THREE.MeshBasicMaterial({
      map: makeBullseyeTexture(),
      transparent: true,
      depthWrite: false,
    }),
  );
  bullseye.rotation.x = -Math.PI / 2;
  bullseye.position.y = 1.55;
  raft.add(bullseye);
  const flag = new THREE.Mesh(
    new THREE.PlaneGeometry(7, 4),
    new THREE.MeshBasicMaterial({ color: 0xff5a4a, side: THREE.DoubleSide }),
  );
  flag.position.set(0, 7, -3);
  raft.add(flag);
  raft.position.set(85, SEA_LEVEL + 0.5, 345);
  scene.add(raft);

  // ---- the hut, the windsock, the runway markings and a beacon at the coastal strip
  const hut = new THREE.Group();
  const house = new THREE.Mesh(
    new THREE.BoxGeometry(14, 6, 10),
    new THREE.MeshStandardMaterial({ color: 0xc9b48c, roughness: 1 }),
  );
  house.position.y = 3;
  hut.add(house);
  const roof = new THREE.Mesh(
    new THREE.ConeGeometry(12, 6, 4),
    new THREE.MeshStandardMaterial({ color: 0x8a4b3c, roughness: 1 }),
  );
  roof.position.y = 10;
  roof.rotation.y = Math.PI / 4;
  hut.add(roof);
  hut.position.set(-318, 0, -96);
  scene.add(hut);

  const windsockPole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.25, 0.35, 16, 6),
    new THREE.MeshStandardMaterial({ color: 0x3a3f4a, roughness: 1 }),
  );
  windsockPole.position.set(-330, 8, 132);
  scene.add(windsockPole);
  const windsock = new THREE.Mesh(
    new THREE.ConeGeometry(2.2, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0xf2a03d, side: THREE.DoubleSide }),
  );
  windsock.geometry.rotateX(Math.PI / 2);
  windsock.position.set(-330, 16, 132);
  scene.add(windsock);

  // a second windsock and beacon on the mountain strip
  const mountainSock = new THREE.Mesh(
    new THREE.ConeGeometry(2.0, 11, 8),
    new THREE.MeshBasicMaterial({ color: 0xf2a03d, side: THREE.DoubleSide }),
  );
  mountainSock.geometry.rotateX(Math.PI / 2);
  mountainSock.position.set(612, 256, 132);
  scene.add(mountainSock);
  const mountainPole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.3, 16, 6),
    new THREE.MeshStandardMaterial({ color: 0x3a3f4a, roughness: 1 }),
  );
  mountainPole.position.set(612, 248, 132);
  scene.add(mountainPole);
  const mountainBeacon = new THREE.Mesh(
    new THREE.SphereGeometry(1.4, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xff5a4a }),
  );
  mountainBeacon.position.set(612, 264, 132);
  scene.add(mountainBeacon);

  const numberTexA = makeNumberTexture('27');
  const numberTexB = makeNumberTexture('09');
  const markA = new THREE.Mesh(
    new THREE.PlaneGeometry(16, 16),
    new THREE.MeshBasicMaterial({ map: numberTexA, transparent: true, depthWrite: false }),
  );
  markA.rotation.x = -Math.PI / 2;
  markA.position.set(-280, 0.6, -104);
  scene.add(markA);
  const markB = markA.clone();
  markB.position.set(-280, 0.6, 104);
  scene.add(markB);

  const tireStrip = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 210),
    new THREE.MeshBasicMaterial({ color: 0x2c2620, transparent: true, opacity: 0.5, depthWrite: false }),
  );
  tireStrip.rotation.x = -Math.PI / 2;
  tireStrip.position.set(-280, 0.55, 0);
  scene.add(tireStrip);

  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(1.4, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xff5a4a }),
  );
  beacon.position.set(-330, 18, 132);
  scene.add(beacon);

  // ---- approach lights: rows of small warm lamps along both strips
  const lampGeo = new THREE.SphereGeometry(1.1, 6, 4);
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffe2b0 });
  const addLamps = (cx, y, z0, z1, dx) => {
    for (let z = z0; z <= z1; z += 20) {
      for (const s of [-1, 1]) {
        const lamp = new THREE.Mesh(lampGeo, lampMat);
        lamp.position.set(cx + s * dx, y, z);
        scene.add(lamp);
      }
    }
  };
  addLamps(-280, 1.4, -110, 110, 34);
  addLamps(580, 241.4, -80, 80, 27);

  // ---- the volcano breathes: a slow smoke plume above the crater rim
  const plumeTex = makeGlowTexture('rgba(205,200,195,1)');
  const plume = [];
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: plumeTex, color: 0xb8b2aa, transparent: true, opacity: 0.16, depthWrite: false }),
    );
    sprite.position.set(
      380 + Math.cos(a) * (90 + (i % 5) * 22),
      350 + (i % 4) * 18,
      Math.sin(a) * (90 + (i % 5) * 22),
    );
    sprite.scale.setScalar(45 + (i % 6) * 16);
    sprite.userData.base = sprite.position.clone();
    sprite.userData.i = i;
    scene.add(sprite);
    plume.push(sprite);
  }

  // ---- high clouds for depth
  const cloudTex = makeGlowTexture('rgba(255,235,215,1)');
  const clouds = [];
  for (let i = 0; i < 9; i++) {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: cloudTex, color: 0xf6d9bd, transparent: true, opacity: 0.3, depthWrite: false }),
    );
    sprite.position.set(-900 + i * 300 + (i % 3) * 90, 430 + (i % 3) * 130, -600 + (i % 4) * 340);
    sprite.scale.setScalar(240 + (i % 4) * 120);
    scene.add(sprite);
    clouds.push(sprite);
  }

  const wind = new THREE.Vector3(3, 0, -1);
  const tmp = new THREE.Vector3();

  function update(dt, elapsed, planePos, planeQuat) {
    oceanMat.emissive.setRGB(0.04 + Math.sin(elapsed * 0.8) * 0.02, 0.23, 0.22);
    glint.material.opacity = 0.16 + Math.sin(elapsed * 0.6) * 0.06;
    wind.set(3.2 + Math.sin(elapsed * 0.21) * 1.6, 0, -1.4 + Math.cos(elapsed * 0.17) * 1.1);
    const w = wind.clone().normalize();
    windsock.lookAt(windsock.position.clone().add(w));
    mountainSock.lookAt(mountainSock.position.clone().add(w));
    beacon.material.color.setHex(Math.floor(elapsed * 2) % 2 ? 0xff5a4a : 0x331111);
    mountainBeacon.material.color.setHex(Math.floor(elapsed * 1.4 + 1) % 2 ? 0xff5a4a : 0x331111);
    for (const s of plume) {
      const i = s.userData.i;
      s.position.y = s.userData.base.y + ((elapsed * 3.2 + i * 5) % 110);
      s.position.x = s.userData.base.x + Math.sin(elapsed * 0.25 + i) * 10;
      s.position.z = s.userData.base.z + Math.cos(elapsed * 0.2 + i * 1.7) * 8;
      s.scale.setScalar((45 + (i % 6) * 16) * (1 + 0.08 * Math.sin(elapsed * 0.8 + i)));
      s.material.opacity = 0.1 + 0.07 * (0.5 + 0.5 * Math.sin(elapsed * 0.6 + i));
    }
    for (const c of clouds) {
      c.position.x = ((c.position.x + elapsed * 4) % 2400 + 2400) % 2400 - 1200;
      c.material.opacity = 0.22 + 0.1 * (0.5 + 0.5 * Math.sin(elapsed * 0.3 + c.position.y));
    }
    // Rings: light up when the aircraft passes through them.
    if (planePos) {
      for (const ring of rings) {
        if (ring.active) continue;
        const local = tmp.copy(ring.position).sub(planePos).applyQuaternion(planeQuat.clone().invert());
        if (Math.abs(local.z) < 26 && Math.hypot(local.x, local.y) < 34) {
          ring.active = true;
          ring.mesh.material.color.setHex(0xffe6a0);
          ring.glow.material.color.setHex(0xffcc66);
          ring.glow.scale.setScalar(260);
        }
      }
    }
  }

  return {
    heightAt,
    update,
    rings,
    raft,
    wind,
    terrain,
    ocean,
    oceanMat,
    sun,
    RUNWAYS: {
      coastal: { x: -280, z: 0, heading: Math.PI / 2, length: 230, width: 60, height: 0 },
      mountain: { x: 580, z: 0, heading: 0, length: 170, width: 38, height: 240 },
    },
  };
}

function makeBullseyeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  const rings = [
    [128, 128, 124, 'rgba(20,20,24,0.9)'],
    [128, 128, 96, 'rgba(245,240,225,0.95)'],
    [128, 128, 68, 'rgba(20,20,24,0.9)'],
    [128, 128, 40, 'rgba(245,240,225,0.95)'],
    [128, 128, 16, 'rgba(20,20,24,0.95)'],
  ];
  for (const [x, y, r, color] of rings) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}