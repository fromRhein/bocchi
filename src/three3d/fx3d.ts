/** 3D 战场特效：程序化贴图、体积雾片、爆炸/炮击/展开/毒气与战场氛围 */
import type { Key } from "./board3d";

type ThreeModule = Record<string, any>;

export interface Fx3DHandle {
  update: (dt: number, fadeDt?: number) => void;
  setFog: (keys: Key[], rows: number, cols: number) => void;
  setGas: (keys: Key[], rows: number, cols: number) => void;
  blast: (key: Key, rows: number, cols: number, scale: number) => void;
  impact: (key: Key, rows: number, cols: number, scale: number) => void;
  muzzle: (key: Key, rows: number, cols: number, dx: number, dz: number) => void;
  unfold: (key: Key, rows: number, cols: number, owner: "red" | "blue") => void;
  gasBurst: (key: Key, rows: number, cols: number) => void;
  dust: (key: Key, rows: number, cols: number) => void;
  tracer: (from: Key, to: Key, rows: number, cols: number, owner: "red" | "blue") => void;
  atmosphere: (rows: number, cols: number) => void;
  clear: () => void;
  info: () => Record<string, number>;
  destroy: () => void;
}

interface Particle {
  sprite: any;
  material: any;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  fromScale: number;
  toScale: number;
  fromOpacity: number;
  toOpacity: number;
  gravity: number;
}

interface RingActor {
  mesh: any;
  material: any;
  age: number;
  life: number;
  fromScale: number;
  toScale: number;
  opacity: number;
}

interface DebrisActor {
  mesh: any;
  vx: number;
  vy: number;
  vz: number;
  spin: number;
  age: number;
  life: number;
  ground: number;
}

interface StubActor {
  mesh: any;
  fromY: number;
  toY: number;
  age: number;
  life: number;
  material: any;
}

interface TracerActor {
  mesh: any;
  material: any;
  age: number;
  life: number;
}

interface Cloud {
  sprite: any;
  x: number;
  z: number;
  y: number;
  phase: number;
  sway: number;
  speed: number;
}

interface EffectCloud extends Cloud {
  material: any;
  key: Key;
  rows: number;
  cols: number;
  baseOpacity: number;
  baseScale: number;
  fade: number;
  target: number;
}

function hash(x: number, y: number, seed: number): number {
  const value = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return value - Math.floor(value);
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function noise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const a = hash(xi, yi, seed);
  const b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed);
  const d = hash(xi + 1, yi + 1, seed);
  const u = smooth(xf);
  const v = smooth(yf);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

function fbm(x: number, y: number, seed: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += noise(x * freq, y * freq, seed + i * 17.3) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function canvasTexture(THREE: ThreeModule, size: number, paint: (data: Uint8ClampedArray) => void): any {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("无法创建特效画布");
  const image = ctx.createImageData(size, size);
  paint(image.data);
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 2;
  return texture;
}

function cloudTexture(THREE: ThreeModule, seed: number): any {
  return canvasTexture(THREE, 192, (data) => {
    for (let y = 0; y < 192; y += 1) {
      for (let x = 0; x < 192; x += 1) {
        const nx = x / 192;
        const ny = y / 192;
        const dx = nx - 0.5;
        const dy = ny - 0.5;
        const radial = clamp01(1 - Math.sqrt(dx * dx + dy * dy) * 2.05);
        const n = fbm(nx * 5.5, ny * 5.5, seed, 5);
        const wisps = fbm(nx * 13, ny * 13, seed + 9.4, 3);
        const alpha = clamp01(radial * (0.45 + n * 0.9) * (0.62 + wisps * 0.65));
        const shade = 208 + Math.round((n - 0.5) * 36);
        const index = (y * 192 + x) * 4;
        data[index] = shade;
        data[index + 1] = shade;
        data[index + 2] = shade;
        data[index + 3] = Math.round(alpha * 255);
      }
    }
  });
}

function fireTexture(THREE: ThreeModule): any {
  return canvasTexture(THREE, 128, (data) => {
    for (let y = 0; y < 128; y += 1) {
      for (let x = 0; x < 128; x += 1) {
        const dx = x / 128 - 0.5;
        const dy = y / 128 - 0.5;
        const radial = clamp01(1 - Math.sqrt(dx * dx + dy * dy) * 2.2);
        const n = fbm(x / 128 * 8, y / 128 * 8, 5.1, 4);
        const core = clamp01(radial * 1.25 - n * 0.22);
        const index = (y * 128 + x) * 4;
        data[index] = 255;
        data[index + 1] = Math.round(110 + core * 145);
        data[index + 2] = Math.round(20 + core * 78);
        data[index + 3] = Math.round(clamp01(core * 1.6) * 255);
      }
    }
  });
}

function softTexture(THREE: ThreeModule, hardness: number): any {
  return canvasTexture(THREE, 96, (data) => {
    for (let y = 0; y < 96; y += 1) {
      for (let x = 0; x < 96; x += 1) {
        const dx = x / 96 - 0.5;
        const dy = y / 96 - 0.5;
        const radial = clamp01(1 - Math.sqrt(dx * dx + dy * dy) * 2);
        const index = (y * 96 + x) * 4;
        const value = Math.round(255 * radial);
        data[index] = 255;
        data[index + 1] = value;
        data[index + 2] = Math.round(value * (1 - hardness * 0.35));
        data[index + 3] = Math.round(clamp01(radial * 1.35) * 255);
      }
    }
  });
}

function ringTexture(THREE: ThreeModule): any {
  return canvasTexture(THREE, 128, (data) => {
    for (let y = 0; y < 128; y += 1) {
      for (let x = 0; x < 128; x += 1) {
        const dx = x / 128 - 0.5;
        const dy = y / 128 - 0.5;
        const radial = Math.sqrt(dx * dx + dy * dy) * 2;
        const band = clamp01(1 - Math.abs(radial - 0.72) / 0.19);
        const alpha = Math.round(smooth(band) * 190);
        const index = (y * 128 + x) * 4;
        data[index] = 255;
        data[index + 1] = 238;
        data[index + 2] = 208;
        data[index + 3] = alpha;
      }
    }
  });
}

function scorchTexture(THREE: ThreeModule): any {
  return canvasTexture(THREE, 192, (data) => {
    for (let y = 0; y < 192; y += 1) {
      for (let x = 0; x < 192; x += 1) {
        const dx = x / 192 - 0.5;
        const dy = y / 192 - 0.5;
        const radial = clamp01(1 - Math.sqrt(dx * dx + dy * dy) * 2.15);
        const n = fbm(x / 192 * 7, y / 192 * 7, 2.9, 4);
        const alpha = clamp01(radial * (0.52 + n * 0.85) - 0.12);
        const index = (y * 192 + x) * 4;
        data[index] = 18;
        data[index + 1] = 16;
        data[index + 2] = 13;
        data[index + 3] = Math.round(alpha * 225);
      }
    }
  });
}

export function createFx3D(THREE: ThreeModule, scene: any, locate: (key: Key, rows: number, cols: number) => { x: number; z: number }): Fx3DHandle {
  const root = new THREE.Group();
  root.name = "fx3d";
  scene.add(root);

  const textured = {
    fog: [cloudTexture(THREE, 3.1), cloudTexture(THREE, 8.4), cloudTexture(THREE, 14.9)],
    gas: [cloudTexture(THREE, 21.2), cloudTexture(THREE, 27.6)],
    fire: fireTexture(THREE),
    spark: softTexture(THREE, 0.9),
    flash: softTexture(THREE, 0.4),
    ring: ringTexture(THREE),
    scorch: scorchTexture(THREE),
    dust: softTexture(THREE, 0.55),
  };

  const fogShared = [0.78, 0.68, 0.56].map((opacity, index) => new THREE.SpriteMaterial({
    map: textured.fog[index % textured.fog.length],
    color: 0x07090c,
    transparent: true,
    opacity,
    depthWrite: false,
    depthTest: false,
    blending: THREE.NormalBlending,
    fog: false,
  }));
  const gasShared = [0.8, 0.7, 0.58].map((opacity, index) => new THREE.SpriteMaterial({
    map: textured.gas[index % textured.gas.length],
    color: 0x4f8a36,
    transparent: true,
    opacity,
    depthWrite: false,
    depthTest: false,
    blending: THREE.NormalBlending,
    fog: false,
  }));

  const fogGroup = new THREE.Group();
  const gasGroup = new THREE.Group();
  const ambientGroup = new THREE.Group();
  root.add(fogGroup, gasGroup, ambientGroup);

  let fogSignature = "";
  let gasSignature = "";
  const fogClouds: EffectCloud[] = [];
  const gasClouds: EffectCloud[] = [];
  const particles: Particle[] = [];
  const rings: RingActor[] = [];
  const debris: DebrisActor[] = [];
  const stubs: StubActor[] = [];
  const tracers: TracerActor[] = [];
  const decals: RingActor[] = [];
  const smokeColumns: Cloud[] = [];
  const embers: Cloud[] = [];
  let elapsed = 0;
  let destroyed = false;

  const flashLight = new THREE.PointLight(0xffa363, 0, 14, 2);
  scene.add(flashLight);

  function makeSprite(map: any, color: number, opacity: number, additive: boolean, depthTest: boolean): any {
    const material = new THREE.SpriteMaterial({
      map,
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      depthTest,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.renderOrder = additive ? 18 : 16;
    return sprite;
  }

  function addParticle(map: any, color: number, x: number, y: number, z: number, scale: number, life: number, opts: any = {}): void {
    const sprite = makeSprite(map, color, opts.opacity ?? 0.9, opts.additive === true, opts.depthTest !== false);
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(scale);
    root.add(sprite);
    particles.push({
      sprite,
      material: sprite.material,
      vx: opts.vx ?? 0,
      vy: opts.vy ?? 0,
      vz: opts.vz ?? 0,
      age: 0,
      life,
      fromScale: scale,
      toScale: opts.toScale ?? scale * 1.7,
      fromOpacity: opts.opacity ?? 0.9,
      toOpacity: opts.toOpacity ?? 0,
      gravity: opts.gravity ?? 0,
    });
  }

  function addRing(x: number, z: number, color: number, fromScale: number, toScale: number, life: number, y = 0.08): void {
    const material = new THREE.MeshBasicMaterial({
      map: textured.ring,
      color,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(fromScale);
    mesh.renderOrder = 7;
    root.add(mesh);
    rings.push({ mesh, material, age: 0, life, fromScale, toScale, opacity: 0.8 });
  }

  function addScorch(x: number, z: number, scale: number): void {
    const material = new THREE.MeshBasicMaterial({
      map: textured.scorch,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, 0.035, z);
    mesh.scale.setScalar(scale);
    mesh.rotation.y = Math.random() * Math.PI * 2;
    mesh.renderOrder = 3;
    root.add(mesh);
    decals.push({ mesh, material, age: 0, life: 24, fromScale: scale, toScale: scale, opacity: 0.58 });
    if (decals.length > 34) {
      const old = decals.shift();
      if (old !== undefined) {
        root.remove(old.mesh);
        old.material.dispose();
        old.mesh.geometry.dispose();
      }
    }
  }

  function addDebris(x: number, z: number, color: number, count: number, power: number): void {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.86, metalness: 0.2 });
    for (let i = 0; i < count; i += 1) {
      const size = 0.06 + Math.random() * 0.12;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size * 0.7, size * 1.4), material);
      mesh.position.set(x + (Math.random() - 0.5) * 0.6, 0.35 + Math.random() * 0.7, z + (Math.random() - 0.5) * 0.6);
      mesh.castShadow = true;
      root.add(mesh);
      debris.push({
        mesh,
        vx: (Math.random() - 0.5) * power,
        vy: 1.6 + Math.random() * power * 0.7,
        vz: (Math.random() - 0.5) * power,
        spin: (Math.random() - 0.5) * 12,
        age: 0,
        life: 1.2 + Math.random() * 0.9,
        ground: 0.04,
      });
    }
  }

  function addStub(x: number, z: number, color: number, angle: number): void {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.16 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.28, 0.26), material);
    mesh.position.set(x, 1.4, z);
    mesh.rotation.y = angle;
    mesh.castShadow = true;
    root.add(mesh);
    stubs.push({ mesh, fromY: 1.4, toY: 0.16, age: 0, life: 0.55, material });
  }

  function burst(x: number, z: number, power: number, big: boolean): void {
    flashLight.position.set(x, 1.2, z);
    flashLight.intensity = big ? 18 : 10;
    addParticle(textured.flash, 0xffd7a0, x, 0.65, z, big ? 2.6 : 1.9, 0.1, { additive: true, opacity: 0.45, toScale: big ? 4.0 : 2.8 });
    addParticle(textured.fire, 0xb93a0d, x, 0.5, z, 3.4, 1.3, { opacity: 0.72, toScale: 7.4, vy: 0.7, toOpacity: 0 });
    addParticle(textured.fire, 0xff5a14, x, 0.55, z, 3.0, 1.0, { opacity: 0.95, toScale: 7.0, vy: 0.95, toOpacity: 0 });
    addParticle(textured.fire, 0xffb066, x, 0.7, z, 1.6, 0.5, { additive: true, opacity: 0.45, toScale: 4.2, vy: 1.1, toOpacity: 0 });
    for (let i = 0; i < (big ? 4 : 2); i += 1) {
      addParticle(textured.fog[i % 3], 0x2d2823, x + (Math.random() - 0.5) * 0.9, 0.4, z + (Math.random() - 0.5) * 0.9, 2.0 + Math.random(), 2.4 + Math.random() * 1.4, {
        opacity: 0.5,
        toScale: 8.0 + Math.random() * 3.0,
        vy: 1.0 + Math.random() * 0.8,
        toOpacity: 0,
      });
    }
    for (let i = 0; i < (big ? 22 : 14); i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.8 + Math.random() * 3.2 * power;
      addParticle(textured.fire, 0xffa054, x + (Math.random() - 0.5) * 0.6, 0.28 + Math.random() * 1.0, z + (Math.random() - 0.5) * 0.6, 0.8 + Math.random() * 1.1, 0.55 + Math.random() * 0.7, {
        additive: false,
        opacity: 0.95,
        toScale: 2.8 + Math.random() * 2.2,
        vx: Math.cos(angle) * speed,
        vz: Math.sin(angle) * speed,
        vy: 0.8 + Math.random() * 2.2,
        gravity: -2.2,
      });
    }
    for (let i = 0; i < (big ? 18 : 11); i += 1) {
      const angle = Math.random() * Math.PI * 2;
      addParticle(textured.spark, 0xffe0a2, x, 0.5 + Math.random() * 0.7, z, 0.1 + Math.random() * 0.1, 0.45 + Math.random() * 0.5, {
        additive: true,
        opacity: 0.95,
        vx: Math.cos(angle) * (1.5 + Math.random() * 5),
        vz: Math.sin(angle) * (1.5 + Math.random() * 5),
        vy: 2 + Math.random() * 4,
        gravity: -9,
      });
    }
    for (let i = 0; i < (big ? 24 : 15); i += 1) {
      const angle = Math.random() * Math.PI * 2;
      addParticle(textured.fog[i % 3], 0x3a332c, x + (Math.random() - 0.5) * 1.0, 0.3 + Math.random() * 1.3, z + (Math.random() - 0.5) * 1.0, 1.5 + Math.random() * 1.5, 1.7 + Math.random() * 1.8, {
        opacity: 0.5 + Math.random() * 0.2,
        toScale: 6.2 + Math.random() * 3.2,
        vx: Math.cos(angle) * (0.3 + Math.random() * 0.9),
        vz: Math.sin(angle) * (0.3 + Math.random() * 0.9),
        vy: 0.35 + Math.random() * 0.8,
        gravity: 0.16,
        toOpacity: 0,
      });
    }
    addRing(x, z, 0xffc27a, 0.8, big ? 7.0 : 4.6, 0.55);
    addScorch(x, z, big ? 2.6 : 1.7);
    addDebris(x, z, 0x3d352d, big ? 7 : 3, big ? 3.2 : 2.2);
  }

  function advanceCloud(item: EffectCloud, dt: number): number {
    const duration = item.target === 1 ? 1.05 : 1.3;
    item.fade = clamp01(item.fade + (item.target === 1 ? dt : -dt) / duration);
    const eased = item.fade * item.fade * (3 - 2 * item.fade);
    item.material.opacity = item.baseOpacity * eased;
    return eased;
  }

  function disposeCloud(group: any, item: EffectCloud): void {
    group.remove(item.sprite);
    item.material.dispose();
  }

  function setClouds(group: any, list: EffectCloud[], keys: Key[], rows: number, cols: number, kind: "fog" | "gas"): void {
    // 尺寸变化时旧云的位置全部失效，直接清空重建；同尺寸下按格差分，让消失的云慢慢淡出。
    if (list.length > 0 && (list[0].rows !== rows || list[0].cols !== cols)) {
      for (const item of list) disposeCloud(group, item);
      list.length = 0;
    }
    const wanted = new Set(keys);
    for (const item of list) item.target = wanted.has(item.key) ? 1 : 0;
    for (const key of wanted) {
      if (list.some((item) => item.key === key)) continue;
      const point = locate(key, rows, cols);
      const layers = 3;
      for (let layer = 0; layer < layers; layer += 1) {
        const template = kind === "fog" ? fogShared[layer] : gasShared[layer % gasShared.length];
        const material = template.clone();
        material.opacity = 0;
        const sprite = new THREE.Sprite(material);
        const baseScale = kind === "fog" ? 5.4 + Math.random() * 1.0 : 5.4 + Math.random() * 0.9;
        const spread = kind === "fog" ? 1.5 : 1.3;
        const baseY = kind === "fog" ? 0.1 + layer * 0.58 : 0.24 + layer * 0.52;
        sprite.position.set(
          point.x + (Math.random() - 0.5) * spread,
          baseY,
          point.z + (Math.random() - 0.5) * spread,
        );
        sprite.scale.setScalar(baseScale * 0.55);
        sprite.renderOrder = kind === "fog" ? 24 : 20;
        group.add(sprite);
        list.push({
          sprite,
          material,
          key,
          rows,
          cols,
          x: sprite.position.x,
          z: sprite.position.z,
          y: sprite.position.y,
          phase: Math.random() * Math.PI * 2,
          sway: kind === "fog" ? 0.16 + Math.random() * 0.14 : 0.2 + Math.random() * 0.14,
          speed: kind === "fog" ? 0.18 + Math.random() * 0.16 : 0.3 + Math.random() * 0.2,
          baseOpacity: template.opacity,
          baseScale,
          fade: 0,
          target: 1,
        });
      }
    }
  }

  function setFog(keys: Key[], rows: number, cols: number): void {
    const signature = rows + "x" + cols + ":" + keys.slice().sort().join("|");
    if (signature === fogSignature) return;
    fogSignature = signature;
    setClouds(fogGroup, fogClouds, keys, rows, cols, "fog");
  }

  function setGas(keys: Key[], rows: number, cols: number): void {
    const signature = rows + "x" + cols + ":" + keys.slice().sort().join("|");
    if (signature === gasSignature) return;
    gasSignature = signature;
    setClouds(gasGroup, gasClouds, keys, rows, cols, "gas");
  }

  function addTracer(from: Key, to: Key, rows: number, cols: number, owner: "red" | "blue"): void {
    const a = locate(from, rows, cols);
    const b = locate(to, rows, cols);
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (length < 0.05) return;
    const geometry = new THREE.CylinderGeometry(0.08, 0.08, length, 6);
    const material = new THREE.MeshBasicMaterial({
      color: owner === "red" ? 0xffb066 : 0xffcf8a,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set((a.x + b.x) / 2, 0.62, (a.z + b.z) / 2);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx / length, 0, dz / length));
    mesh.renderOrder = 23;
    root.add(mesh);
    tracers.push({ mesh, material, age: 0, life: 0.5 });
    for (let i = 1; i <= 3; i += 1) {
      const t = i / 4;
      addParticle(textured.spark, 0xffd49a, a.x + dx * t, 0.62, a.z + dz * t, 0.5, 0.38, {
        additive: true,
        opacity: 0.75,
        toScale: 0.1,
        toOpacity: 0,
      });
    }
  }

  function createAtmosphere(rows: number, cols: number): void {
    while (ambientGroup.children.length > 0) ambientGroup.remove(ambientGroup.children[0]);
    smokeColumns.length = 0;
    embers.length = 0;
    const width = cols * 3;
    const depth = rows * 3;
    for (let i = 0; i < 20; i += 1) {
      const angle = (i / 20) * Math.PI * 2 + Math.random() * 0.3;
      const radius = Math.max(width, depth) * (0.62 + Math.random() * 0.45);
      const sprite = makeSprite(textured.fog[i % 3], 0x4a463f, 0.1 + Math.random() * 0.08, false, true);
      sprite.position.set(Math.cos(angle) * radius, 2.4 + Math.random() * 5.5, Math.sin(angle) * radius);
      sprite.scale.setScalar(12 + Math.random() * 16);
      sprite.renderOrder = 1;
      ambientGroup.add(sprite);
      smokeColumns.push({ sprite, x: sprite.position.x, z: sprite.position.z, y: sprite.position.y, phase: Math.random() * Math.PI * 2, sway: 1.2 + Math.random() * 2.4, speed: 0.05 + Math.random() * 0.09 });
    }
    for (let i = 0; i < 34; i += 1) {
      const sprite = makeSprite(textured.spark, 0xff6a30, 0.13 + Math.random() * 0.14, true, false);
      sprite.position.set((Math.random() - 0.5) * width * 1.4, 0.3 + Math.random() * 2.4, (Math.random() - 0.5) * depth * 1.4);
      sprite.scale.setScalar(0.035 + Math.random() * 0.055);
      sprite.renderOrder = 9;
      ambientGroup.add(sprite);
      embers.push({ sprite, x: sprite.position.x, z: sprite.position.z, y: sprite.position.y, phase: Math.random() * Math.PI * 2, sway: 0.2 + Math.random() * 0.3, speed: 0.18 + Math.random() * 0.3 });
    }
  }

  function update(dt: number, fadeDt = dt): void {
    if (destroyed) return;
    // 云的淡入淡出按真实时间推进；低帧率或后台标签页也不会把动画拖成慢动作。
    const cloudStep = Math.min(1, Math.max(0, fadeDt));
    elapsed += dt;
    flashLight.intensity *= Math.max(0, 1 - dt * 11);

    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const item = particles[i];
      item.age += dt;
      const ratio = clamp01(item.age / item.life);
      item.vy += item.gravity * dt;
      item.sprite.position.x += item.vx * dt;
      item.sprite.position.y += item.vy * dt;
      item.sprite.position.z += item.vz * dt;
      item.vx *= Math.max(0, 1 - dt * 0.9);
      item.vz *= Math.max(0, 1 - dt * 0.9);
      const scale = item.fromScale + (item.toScale - item.fromScale) * ratio;
      item.sprite.scale.setScalar(Math.max(0.01, scale));
      item.material.opacity = item.fromOpacity + (item.toOpacity - item.fromOpacity) * ratio;
      if (ratio >= 1) {
        root.remove(item.sprite);
        item.material.dispose();
        particles.splice(i, 1);
      }
    }

    for (let i = rings.length - 1; i >= 0; i -= 1) {
      const item = rings[i];
      item.age += dt;
      const ratio = clamp01(item.age / item.life);
      item.mesh.scale.setScalar(item.fromScale + (item.toScale - item.fromScale) * ratio);
      item.material.opacity = item.opacity * (1 - ratio);
      if (ratio >= 1) {
        root.remove(item.mesh);
        item.material.dispose();
        item.mesh.geometry.dispose();
        rings.splice(i, 1);
      }
    }

    for (let i = debris.length - 1; i >= 0; i -= 1) {
      const item = debris[i];
      item.age += dt;
      item.vy -= 11 * dt;
      item.mesh.position.x += item.vx * dt;
      item.mesh.position.y += item.vy * dt;
      item.mesh.position.z += item.vz * dt;
      item.mesh.rotation.x += item.spin * dt;
      item.mesh.rotation.z += item.spin * 0.7 * dt;
      if (item.mesh.position.y < item.ground) {
        item.mesh.position.y = item.ground;
        item.vy = Math.abs(item.vy) * 0.28;
        item.vx *= 0.6;
        item.vz *= 0.6;
      }
      if (item.age >= item.life) {
        root.remove(item.mesh);
        item.mesh.geometry.dispose();
        debris.splice(i, 1);
      }
    }

    for (let i = tracers.length - 1; i >= 0; i -= 1) {
      const item = tracers[i];
      item.age += dt;
      const ratio = clamp01(item.age / item.life);
      item.material.opacity = 0.92 * (1 - ratio) * (1 - ratio);
      if (ratio >= 1) {
        root.remove(item.mesh);
        item.material.dispose();
        item.mesh.geometry.dispose();
        tracers.splice(i, 1);
      }
    }

    for (let i = stubs.length - 1; i >= 0; i -= 1) {
      const item = stubs[i];
      item.age += dt;
      const ratio = clamp01(item.age / item.life);
      item.mesh.position.y = item.fromY + (item.toY - item.fromY) * (1 - (1 - ratio) * (1 - ratio));
      item.mesh.rotation.z = (1 - ratio) * 0.2;
      if (ratio >= 1) {
        root.remove(item.mesh);
        item.mesh.geometry.dispose();
        stubs.splice(i, 1);
      }
    }

    for (let i = decals.length - 1; i >= 0; i -= 1) {
      const item = decals[i];
      item.age += dt;
      item.material.opacity = item.opacity * clamp01((item.life - item.age) / 4);
      if (item.age >= item.life) {
        root.remove(item.mesh);
        item.material.dispose();
        item.mesh.geometry.dispose();
        decals.splice(i, 1);
      }
    }

    for (let i = fogClouds.length - 1; i >= 0; i -= 1) {
      const item = fogClouds[i];
      const eased = advanceCloud(item, cloudStep);
      if (item.target === 0 && item.fade <= 0) {
        disposeCloud(fogGroup, item);
        fogClouds.splice(i, 1);
        continue;
      }
      item.sprite.position.x = item.x + Math.sin(elapsed * item.speed + item.phase) * item.sway;
      item.sprite.position.z = item.z + Math.cos(elapsed * item.speed * 0.8 + item.phase) * item.sway * 0.7;
      item.sprite.position.y = item.y + Math.sin(elapsed * 0.35 + item.phase) * 0.06;
      item.sprite.scale.setScalar(item.baseScale * (0.55 + 0.45 * eased));
    }
    for (let i = gasClouds.length - 1; i >= 0; i -= 1) {
      const item = gasClouds[i];
      const eased = advanceCloud(item, cloudStep);
      if (item.target === 0 && item.fade <= 0) {
        disposeCloud(gasGroup, item);
        gasClouds.splice(i, 1);
        continue;
      }
      item.sprite.position.x = item.x + Math.sin(elapsed * item.speed + item.phase) * item.sway;
      item.sprite.position.z = item.z + Math.cos(elapsed * item.speed * 0.75 + item.phase) * item.sway;
      const pulse = 1 + Math.sin(elapsed * 0.8 + item.phase) * 0.04;
      item.sprite.scale.setScalar(item.baseScale * (0.55 + 0.45 * eased) * pulse);
    }
    for (const item of smokeColumns) {
      item.sprite.position.x = item.x + Math.sin(elapsed * item.speed + item.phase) * item.sway;
      item.sprite.position.z = item.z + Math.cos(elapsed * item.speed * 1.3 + item.phase) * item.sway * 0.4;
    }
    for (const item of embers) {
      item.sprite.position.y = 0.2 + ((item.y + elapsed * item.speed) % 3.4);
      item.sprite.position.x = item.x + Math.sin(elapsed * 0.8 + item.phase) * item.sway;
    }
  }

  function clear(): void {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      root.remove(particles[i].sprite);
      particles[i].material.dispose();
    }
    particles.length = 0;
    for (let i = rings.length - 1; i >= 0; i -= 1) {
      root.remove(rings[i].mesh);
      rings[i].material.dispose();
      rings[i].mesh.geometry.dispose();
    }
    rings.length = 0;
    for (let i = debris.length - 1; i >= 0; i -= 1) {
      root.remove(debris[i].mesh);
      debris[i].mesh.geometry.dispose();
    }
    debris.length = 0;
    for (let i = stubs.length - 1; i >= 0; i -= 1) {
      root.remove(stubs[i].mesh);
      stubs[i].mesh.geometry.dispose();
    }
    stubs.length = 0;
    for (let i = tracers.length - 1; i >= 0; i -= 1) {
      root.remove(tracers[i].mesh);
      tracers[i].material.dispose();
      tracers[i].mesh.geometry.dispose();
    }
    tracers.length = 0;
    for (let i = decals.length - 1; i >= 0; i -= 1) {
      root.remove(decals[i].mesh);
      decals[i].material.dispose();
      decals[i].mesh.geometry.dispose();
    }
    decals.length = 0;
    for (const item of fogClouds) disposeCloud(fogGroup, item);
    fogClouds.length = 0;
    for (const item of gasClouds) disposeCloud(gasGroup, item);
    gasClouds.length = 0;
    fogSignature = "";
    gasSignature = "";
  }

  function cloudOpacity(list: EffectCloud[]): number {
    if (list.length === 0) return 0;
    let total = 0;
    for (const item of list) total += item.material.opacity;
    return Number((total / list.length).toFixed(3));
  }

  function info(): Record<string, number> {
    return {
      particles: particles.length,
      fogClouds: fogClouds.length,
      gasClouds: gasClouds.length,
      fogOpacity: cloudOpacity(fogClouds),
      gasOpacity: cloudOpacity(gasClouds),
      smokeColumns: smokeColumns.length,
      decals: decals.length,
      tracers: tracers.length,
    };
  }

  function destroy(): void {
    destroyed = true;
    clear();
    while (root.children.length > 0) root.remove(root.children[0]);
    scene.remove(root);
    scene.remove(flashLight);
    for (const material of [...fogShared, ...gasShared]) material.dispose();
    for (const value of Object.values(textured)) {
      if (Array.isArray(value)) {
        for (const texture of value) texture.dispose();
      } else {
        value.dispose();
      }
    }
  }

  return {
    update,
    setFog,
    setGas,
    blast: (key, rows, cols, scale) => {
      const p = locate(key, rows, cols);
      burst(p.x, p.z, scale, scale >= 0.82);
    },
    impact: (key, rows, cols, scale) => {
      const p = locate(key, rows, cols);
      burst(p.x, p.z, Math.max(0.55, scale * 0.7), scale >= 1.3);
    },
    muzzle: (key, rows, cols, dx, dz) => {
      const p = locate(key, rows, cols);
      const length = Math.hypot(dx, dz) || 1;
      const ux = dx / length;
      const uz = dz / length;
      flashLight.position.set(p.x, 0.9, p.z);
      flashLight.intensity = 9;
      for (let i = 0; i < 7; i += 1) {
        addParticle(textured.fire, 0xffc06a, p.x + ux * 0.8, 0.6, p.z + uz * 0.8, 0.4 + Math.random() * 0.45, 0.28 + Math.random() * 0.25, {
          additive: true,
          opacity: 0.95,
          toScale: 1.5,
          vx: ux * (3 + Math.random() * 4) + (Math.random() - 0.5),
          vz: uz * (3 + Math.random() * 4) + (Math.random() - 0.5),
          vy: Math.random() * 1.2,
        });
      }
      for (let i = 0; i < 6; i += 1) {
        addParticle(textured.spark, 0xffe2a8, p.x + ux * 0.9, 0.7, p.z + uz * 0.9, 0.08, 0.35 + Math.random() * 0.3, {
          additive: true,
          opacity: 0.9,
          vx: ux * (4 + Math.random() * 6) + (Math.random() - 0.5) * 2,
          vz: uz * (4 + Math.random() * 6) + (Math.random() - 0.5) * 2,
          vy: Math.random() * 2,
          gravity: -5,
        });
      }
      for (let i = 0; i < 4; i += 1) {
        addParticle(textured.fog[0], 0x675b4c, p.x + ux * 1.1, 0.5, p.z + uz * 1.1, 0.7, 1.1 + Math.random() * 0.6, {
          opacity: 0.22,
          toScale: 2.4,
          vx: ux * (1 + Math.random() * 2),
          vz: uz * (1 + Math.random() * 2),
          vy: 0.2,
          toOpacity: 0,
        });
      }
    },
    unfold: (key, rows, cols, owner) => {
      const p = locate(key, rows, cols);
      const color = owner === "red" ? 0x8d2c1f : 0x27528f;
      for (let i = 0; i < 4; i += 1) {
        const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
        addStub(p.x + Math.cos(angle) * 1.55, p.z + Math.sin(angle) * 1.55, color, -angle);
      }
      addRing(p.x, p.z, 0xd8b67a, 1.2, 7.2, 0.8);
      for (let i = 0; i < 18; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        addParticle(textured.dust, 0x9a8a6c, p.x + Math.cos(angle) * (1 + Math.random() * 3), 0.12, p.z + Math.sin(angle) * (1 + Math.random() * 3), 0.7 + Math.random(), 0.9 + Math.random() * 0.8, {
          opacity: 0.32,
          toScale: 2.6 + Math.random() * 2,
          vx: Math.cos(angle) * 1.8,
          vz: Math.sin(angle) * 1.8,
          vy: 0.2,
          toOpacity: 0,
        });
      }
    },
    gasBurst: (key, rows, cols) => {
      const p = locate(key, rows, cols);
      for (let i = 0; i < 7; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        const sprite = makeSprite(textured.gas[i % 2], 0x8fb66b, 0.26, false, false);
        sprite.position.set(p.x + (Math.random() - 0.5) * 1.2, 0.2 + Math.random() * 0.5, p.z + (Math.random() - 0.5) * 1.2);
        sprite.scale.setScalar(0.8 + Math.random() * 0.8);
        root.add(sprite);
        particles.push({
          sprite,
          material: sprite.material,
          vx: Math.cos(angle) * (0.5 + Math.random() * 1.2),
          vz: Math.sin(angle) * (0.5 + Math.random() * 1.2),
          vy: 0.35 + Math.random() * 0.5,
          age: 0,
          life: 1.8 + Math.random() * 1.4,
          fromScale: 0.8,
          toScale: 2.8 + Math.random() * 1.6,
          fromOpacity: 0.28,
          toOpacity: 0,
          gravity: 0.02,
        });
      }
    },
    atmosphere: createAtmosphere,
    tracer: (from, to, rows, cols, owner) => addTracer(from, to, rows, cols, owner),
    dust: (key, rows, cols) => {
      const p = locate(key, rows, cols);
      addRing(p.x, p.z, 0xbda77a, 0.7, 2.8, 0.55);
      for (let i = 0; i < 5; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        addParticle(textured.dust, 0x9b8d72, p.x, 0.14, p.z, 0.45 + Math.random() * 0.3, 0.75 + Math.random() * 0.5, {
          opacity: 0.3,
          toScale: 1.8,
          vx: Math.cos(angle) * 1.1,
          vz: Math.sin(angle) * 1.1,
          vy: 0.25,
          toOpacity: 0,
        });
      }
    },
    clear,
    info,
    destroy,
  };
}
