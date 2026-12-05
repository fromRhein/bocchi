/** 3D 程序化贴图：铁、钢、黄铜、珐琅、木、麻绳、棋盘格与虚线，全部自绘 */
type ThreeModule = Record<string, any>;

export interface SurfaceTextures {
  map: any;
  bump: any;
}

const surfaceCache = new Map<string, SurfaceTextures>();
const miscCache = new Map<string, any>();

function canvas2d(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("无法创建 2D 画布");
  return { canvas, ctx };
}

function hash2(x: number, y: number, seed: number): number {
  const value = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return value - Math.floor(value);
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  const u = smooth(xf);
  const v = smooth(yf);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

function fbm(x: number, y: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise(x * freq, y * freq, seed + i * 17.3) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

function clamp255(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export interface SurfaceOptions {
  base: [number, number, number];
  /** 大块斑驳幅度 0~1 */
  mottle?: number;
  /** 细碎颗粒强度 0~1 */
  speck?: number;
  /** 纵向流痕强度 0~1 */
  streak?: number;
  /** 崩漆露出底色：颜色 + 覆盖率阈值 */
  chip?: { color: [number, number, number]; amount: number; scale: number } | null;
  seed?: number;
  size?: number;
}

/** 生成一张颜色贴图与对应凹凸贴图（缓存在内存里） */
export function surface(THREE: ThreeModule, key: string, options: SurfaceOptions): SurfaceTextures {
  const cached = surfaceCache.get(key);
  if (cached) return cached;
  const size = options.size ?? 256;
  const { canvas, ctx } = canvas2d(size);
  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext("2d");
  if (bumpCtx === null) throw new Error("无法创建凹凸画布");
  const image = ctx.createImageData(size, size);
  const bumpImage = bumpCtx.createImageData(size, size);
  const seed = options.seed ?? 11.7;
  const mottle = options.mottle ?? 0.24;
  const speck = options.speck ?? 0.1;
  const streak = options.streak ?? 0;
  const base = options.base;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const fx = x / size;
      const fy = y / size;
      const big = fbm(fx * 6.5, fy * 6.5, seed, 4) - 0.5;
      const grain = hash2(x * 3.1, y * 2.7, seed + 4.2) - 0.5;
      const streakValue = streak > 0 ? (fbm(fx * 34, fy * 2.2, seed + 9.1, 3) - 0.5) * streak : 0;
      const chipMask =
        options.chip !== null && options.chip !== undefined
          ? smooth(Math.max(0, Math.min(1, (fbm(fx * options.chip.scale, fy * options.chip.scale, seed + 21.4, 3) - (options.chip.amount - 0.055)) / 0.11)))
          : 0;
      for (let channel = 0; channel < 3; channel += 1) {
        const colorBase = base[channel];
        let value = colorBase * (1 + big * mottle * 2.4 + streakValue * 0.45);
        value += grain * 90 * speck;
        if (chipMask > 0) {
          const chipBase = options.chip!.color[channel];
          const chipVariation = 1 + big * 0.5 + grain * 0.18;
          value = value * (1 - chipMask) + chipBase * chipVariation * chipMask;
        }
        image.data[(y * size + x) * 4 + channel] = clamp255(value);
      }
      image.data[(y * size + x) * 4 + 3] = 255;
      const bump = 128 + big * 90 + grain * 45 - chipMask * 52;
      bumpImage.data[(y * size + x) * 4] = clamp255(bump);
      bumpImage.data[(y * size + x) * 4 + 1] = clamp255(bump);
      bumpImage.data[(y * size + x) * 4 + 2] = clamp255(bump);
      bumpImage.data[(y * size + x) * 4 + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  bumpCtx.putImageData(bumpImage, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.anisotropy = 2;
  const result = { map, bump };
  surfaceCache.set(key, result);
  return result;
}

/** 棋盘格：一格一张贴图，靠 repeat 铺满整块板 */
export function boardTexture(THREE: ThreeModule): any {
  const cached = miscCache.get("board");
  if (cached) return cached;
  const size = 256;
  const { canvas, ctx } = canvas2d(size);
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const fx = x / size;
      const fy = y / size;
      const mottle = (fbm(fx * 5, fy * 5, 3.7, 3) - 0.5) * 12;
      const grain = (hash2(x, y, 8.8) - 0.5) * 7;
      const edge = fx < 0.012 || fy < 0.012 ? 1 : 0;
      const inner = fx > 0.985 || fy > 0.985 ? 0.35 : 0;
      const base = 246 + mottle + grain - edge * 22 - inner * 6;
      const index = (y * size + x) * 4;
      image.data[index] = clamp255(base);
      image.data[index + 1] = clamp255(base - 4);
      image.data[index + 2] = clamp255(base - 16);
      image.data[index + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  miscCache.set("board", texture);
  return texture;
}

/** 补给线虚线：横向一周期一段实线一段空白 */
export function dashTexture(THREE: ThreeModule, color: string): any {
  const key = "dash:" + color;
  const cached = miscCache.get(key);
  if (cached) return cached;
  const width = 128;
  const height = 32;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("无法创建虚线画布");
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(6, 9, 56, 14, 7);
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  miscCache.set(key, texture);
  return texture;
}

/** 要塞序号：透明底 + 衬线数字 */
export function serialTexture(THREE: ThreeModule, text: string): any {
  const key = "serial:" + text;
  const cached = miscCache.get(key);
  if (cached) return cached;
  const size = 256;
  const { canvas, ctx } = canvas2d(size);
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = "#e7d9b6";
  ctx.font = "700 150px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, size / 2, size / 2 + 6);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  miscCache.set(key, texture);
  return texture;
}

function standard(THREE: ThreeModule, textures: SurfaceTextures, roughness: number, metalness: number): any {
  return new THREE.MeshStandardMaterial({
    map: textures.map,
    bumpMap: textures.bump,
    bumpScale: 0.012,
    roughness,
    metalness,
  });
}

/** 全场共用的一套材质 */
export function createMaterials(THREE: ThreeModule): Record<string, any> {
  const iron = surface(THREE, "iron", {
    base: [54, 58, 56],
    mottle: 0.32,
    speck: 0.16,
    streak: 0.12,
    seed: 12.3,
  });
  const steel = surface(THREE, "steel", {
    base: [128, 132, 130],
    mottle: 0.2,
    speck: 0.12,
    streak: 0.2,
    seed: 31.1,
  });
  const brass = surface(THREE, "brass", {
    base: [158, 124, 58],
    mottle: 0.26,
    speck: 0.1,
    streak: 0.14,
    seed: 44.7,
  });
  const red = surface(THREE, "enamel-red", {
    base: [92, 33, 24],
    mottle: 0.16,
    speck: 0.08,
    chip: { color: [46, 44, 42], amount: 0.635, scale: 9.5 },
    seed: 55.2,
  });
  const blue = surface(THREE, "enamel-blue", {
    base: [25, 48, 88],
    mottle: 0.16,
    speck: 0.08,
    chip: { color: [44, 46, 46], amount: 0.635, scale: 9.5 },
    seed: 66.9,
  });
  const olive = surface(THREE, "olive", {
    base: [74, 80, 52],
    mottle: 0.3,
    speck: 0.14,
    seed: 78.4,
  });
  const wood = surface(THREE, "wood", {
    base: [102, 74, 48],
    mottle: 0.3,
    speck: 0.15,
    streak: 0.5,
    seed: 88.2,
  });
  const rope = surface(THREE, "rope", {
    base: [136, 112, 76],
    mottle: 0.35,
    speck: 0.2,
    seed: 99.6,
  });
  return {
    iron: standard(THREE, iron, 0.72, 0.52),
    steel: standard(THREE, steel, 0.48, 0.72),
    brass: standard(THREE, brass, 0.38, 0.82),
    red: standard(THREE, red, 0.52, 0.2),
    blue: standard(THREE, blue, 0.52, 0.2),
    olive: standard(THREE, olive, 0.68, 0.24),
    wood: standard(THREE, wood, 0.82, 0.06),
    rope: standard(THREE, rope, 0.9, 0.02),
    dark: new THREE.MeshStandardMaterial({ color: 0x2a2c2b, roughness: 0.7, metalness: 0.4 }),
    highlight: new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.92 }),
    ink: new THREE.MeshBasicMaterial({ color: 0x3a332b }),
    gloss: new THREE.MeshStandardMaterial({ color: 0x1b1d1c, roughness: 0.25, metalness: 0.8 }),
  };
}
