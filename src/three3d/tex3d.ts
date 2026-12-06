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
      const mottle = (fbm(fx * 5, fy * 5, 3.7, 3) - 0.5) * 20;
      const grain = (hash2(x, y, 8.8) - 0.5) * 15;
      const stain = smooth(Math.max(0, Math.min(1, (fbm(fx * 3.1, fy * 3.1, 12.4, 3) - 0.5) * 2.4)));
      const edge = fx < 0.018 || fy < 0.018 ? 1 : 0;
      const inner = fx > 0.982 || fy > 0.982 ? 0.45 : 0;
      const base = 84 + mottle + grain - stain * 30 - edge * 28 - inner * 8;
      const index = (y * size + x) * 4;
      image.data[index] = clamp255(base + 5);
      image.data[index + 1] = clamp255(base);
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

/** 战场泥地：焦土、车辙、碎石与灰烬 */
export function groundTexture(THREE: ThreeModule): any {
  const cached = miscCache.get("ground");
  if (cached) return cached;
  const size = 256;
  const { canvas, ctx } = canvas2d(size);
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const fx = x / size;
      const fy = y / size;
      const big = fbm(fx * 4.2, fy * 4.2, 41.7, 4) - 0.5;
      const low = fbm(fx * 1.7, fy * 1.7, 71.3, 3) - 0.5;
      const grain = hash2(x, y, 5.1) - 0.5;
      const track = Math.abs(Math.sin((fx * 9 + fy * 2.2) * Math.PI)) < 0.07 ? 0.18 : 0;
      const ash = smooth(Math.max(0, Math.min(1, (fbm(fx * 9, fy * 9, 18.9, 3) - 0.58) * 4)));
      // 细节层只保留细颗粒，低频大块交给 1:1 的 groundMacro，避免重复出方格
      const base = 52 + big * 18 + low * 12 + grain * 11 + ash * 8 - track * 4;
      const index = (y * size + x) * 4;
      image.data[index] = clamp255(base + ash * 6);
      image.data[index + 1] = clamp255(base - 2 + ash * 4);
      image.data[index + 2] = clamp255(base - 9 + ash * 2);
      image.data[index + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  miscCache.set("ground", texture);
  return texture;
}

/** 战场大范围底色：唯一一张低频焦土/灰烬/车辙图，用来打破 256 细节贴图的重复感 */
export function groundMacroTexture(THREE: ThreeModule): any {
  const cached = miscCache.get("ground-macro");
  if (cached) return cached;
  const size = 768;
  const { canvas, ctx } = canvas2d(size);
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const fx = x / size;
      const fy = y / size;
      const broad = fbm(fx * 1.35 + 2.7, fy * 1.35 + 8.1, 12.7, 4) - 0.5;
      const mid = fbm(fx * 3.2 + 11.2, fy * 3.2 + 4.4, 55.1, 3) - 0.5;
      const burn = smooth(Math.max(0, Math.min(1, (fbm(fx * 2.25, fy * 2.25, 77.7, 3) - 0.58) * 4.2)));
      const ash = smooth(Math.max(0, Math.min(1, (fbm(fx * 5.7, fy * 5.7, 19.2, 2) - 0.63) * 5.5)));
      const track = Math.abs(fy - 0.5 - Math.sin(fx * 3.6 + 0.8) * 0.035 - fx * 0.12) < 0.028 ? 0.08 : 0;
      let tone = 0.52 + broad * 0.54 + mid * 0.17 + ash * 0.09 - burn * 0.24 - track;
      tone = Math.max(0.08, Math.min(0.92, tone));
      const index = (y * size + x) * 4;
      image.data[index] = clamp255(tone * 255);
      image.data[index + 1] = clamp255((tone * 0.93 + ash * 0.03) * 255);
      image.data[index + 2] = clamp255((tone * 0.77 + burn * 0.015) * 255);
      image.data[index + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  miscCache.set("ground-macro", texture);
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

/** 要塞序号：第二版已验收的窄体压印数字，透明底，中心对齐 */
export function serialTexture(THREE: ThreeModule, text: string): any {
  const key = "serial:" + text;
  const cached = miscCache.get(key);
  if (cached) return cached;
  const size = 1024;
  const { canvas, ctx } = canvas2d(size);
  ctx.clearRect(0, 0, size, size);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const family = '"Bahnschrift", "DIN Alternate", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
  // 单字要塞号尽量撑满顶面；多位数按实际宽度自动收字号，避免被画布裁掉
  let fontSize = 980;
  ctx.font = '700 ' + fontSize + "px " + family;
  try {
    (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = "20px";
  } catch {
    /* 旧内核忽略字距 */
  }
  while (fontSize > 380 && ctx.measureText(text).width > 970) {
    fontSize -= 20;
    ctx.font = '700 ' + fontSize + "px " + family;
  }
  // 压印：暗底衬一层，亮面压在上面偏左上，像被模具压出来的
  ctx.fillStyle = "rgba(14,10,8,0.46)";
  ctx.fillText(text, 522, 534);
  ctx.fillStyle = "rgba(209,190,155,0.90)";
  ctx.fillText(text, 512, 522);
  // 做旧：漆被打掉的缺口与细划痕（只落在字面上）
  const rnd = (): number => Math.random();
  ctx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 64; i += 1) {
    ctx.globalAlpha = 0.22 + rnd() * 0.62;
    ctx.beginPath();
    ctx.ellipse(
      320 + rnd() * 400,
      300 + rnd() * 420,
      1.5 + rnd() * 9,
      1.5 + rnd() * 6,
      rnd() * 3.14,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  ctx.strokeStyle = "rgba(0,0,0,1)";
  for (let j = 0; j < 14; j += 1) {
    ctx.globalAlpha = 0.25 + rnd() * 0.4;
    ctx.lineWidth = 1 + rnd() * 2.2;
    const sx = 300 + rnd() * 430;
    const sy = 280 + rnd() * 440;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + (rnd() - 0.5) * 60, sy + (rnd() - 0.5) * 60);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  miscCache.set(key, texture);
  return texture;
}

/* ---------------- 第二版已验收材质：铸铁锈斑 / 掉漆露锈 ---------------- */
type Rgb = [number, number, number];
interface SurfaceSample {
  r: number;
  g: number;
  b: number;
  rough: number;
  h: number;
}
type SurfaceSampler = (u: number, v: number) => SurfaceSample;
interface SurfaceV2 {
  map: any;
  rough: any;
  normal: any;
}
const v2Cache = new Map<string, SurfaceV2>();

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function ironSampler(u: number, v: number): SurfaceSample {
  const n = fbm(u, v, 5, 4);
  const fine = fbm(u + 0.13, v + 0.71, 44, 2);
  const streak = fbm(u * 0.25, v, 6, 3);
  const rustMask = smoothstep(0.54, 0.8, fbm(u + 0.41, v + 0.19, 3, 4));
  const rust = smoothstep(0.3, 0.9, streak) * rustMask;
  const pit = smoothstep(0.7, 0.82, fbm(u + 0.77, v + 0.53, 26, 2));
  let base = mixRgb([44, 48, 47], [70, 74, 70], n);
  base = mixRgb(base, [34, 38, 37], fine * 0.34);
  let col = mixRgb(base, [104, 62, 38], rust * 0.85);
  col = mixRgb(col, [26, 28, 27], pit * 0.62);
  return {
    r: col[0] / 255,
    g: col[1] / 255,
    b: col[2] / 255,
    rough: 0.8 + rust * 0.12 + fine * 0.06,
    h: n * 0.55 + fine * 0.3 - pit * 0.75 + rust * 0.16,
  };
}

function paintSampler(c1: Rgb, c2: Rgb): SurfaceSampler {
  return (u: number, v: number): SurfaceSample => {
    const n = fbm(u, v, 11, 4);
    const fine = fbm(u + 0.5, v + 0.11, 52, 2);
    const chipMask = fbm(u + 0.24, v + 0.68, 6, 4);
    const chipFine = smoothstep(0.4, 0.62, fbm(u + 0.07, v + 0.31, 22, 3));
    const chip = smoothstep(0.655, 0.7, chipMask) * chipFine;
    const wear = smoothstep(0.52, 0.9, fbm(u + 0.83, v + 0.05, 4, 3));
    let paint = mixRgb(c1, c2, n);
    paint = mixRgb(paint, [34, 36, 33], wear * 0.34);
    const rust = mixRgb([72, 50, 36], [96, 66, 44], fine);
    const col = mixRgb(paint, rust, chip);
    return {
      r: col[0] / 255,
      g: col[1] / 255,
      b: col[2] / 255,
      rough: chip > 0.45 ? 0.95 : 0.6 + n * 0.2 + fine * 0.08,
      h: (1 - chip) * (0.22 + fine * 0.12) + chip * (fine * 0.24 - 0.5),
    };
  };
}

function steelSampler(u: number, v: number): SurfaceSample {
  const brush = fbm(u * 0.18, v, 58, 2);
  const n = fbm(u, v, 7, 3);
  const rust = smoothstep(0.72, 0.88, fbm(u + 0.37, v + 0.61, 9, 3)) * 0.7;
  let col = mixRgb([52, 57, 58], [82, 87, 86], n * 0.7 + brush * 0.4);
  col = mixRgb(col, [104, 66, 44], rust);
  return {
    r: col[0] / 255,
    g: col[1] / 255,
    b: col[2] / 255,
    rough: 0.58 + brush * 0.18 + rust * 0.2,
    h: brush * 0.7 + n * 0.25,
  };
}

function brassSampler(u: number, v: number): SurfaceSample {
  const n = fbm(u, v, 9, 3);
  const patina = smoothstep(0.55, 0.78, fbm(u + 0.6, v + 0.2, 5, 4));
  const fine = fbm(u, v, 40, 2);
  let col = mixRgb([118, 92, 46], [166, 133, 72], n);
  col = mixRgb(col, [66, 96, 78], patina * 0.75);
  col = mixRgb(col, [40, 34, 24], fine * 0.15);
  return {
    r: col[0] / 255,
    g: col[1] / 255,
    b: col[2] / 255,
    rough: 0.42 + patina * 0.32 + fine * 0.08,
    h: n * 0.5 + patina * 0.2 + fine * 0.1,
  };
}

function oliveSampler(u: number, v: number): SurfaceSample {
  const n = fbm(u, v, 8, 3);
  const blot = fbm(u + 0.3, v + 0.8, 4, 4);
  const wrap = Math.sin((v * 7 + n * 0.6) * Math.PI * 2) * 0.5 + 0.5;
  let col = mixRgb([58, 61, 43], [82, 84, 58], n);
  col = mixRgb(col, [44, 46, 33], blot * 0.5);
  col = mixRgb(col, [96, 92, 70], wrap * 0.1);
  return {
    r: col[0] / 255,
    g: col[1] / 255,
    b: col[2] / 255,
    rough: 0.86 + n * 0.08,
    h: n * 0.35 + wrap * 0.35,
  };
}

function woodSampler(u: number, v: number): SurfaceSample {
  const warp = fbm(u, v, 4, 3);
  const grain = Math.sin((u * 8 + warp * 1.6) * Math.PI * 2) * 0.5 + 0.5;
  const fine = fbm(u, v, 60, 2);
  let col = mixRgb([62, 44, 32], [92, 67, 46], grain * 0.8 + fine * 0.2);
  col = mixRgb(col, [40, 28, 21], fine * 0.35);
  return {
    r: col[0] / 255,
    g: col[1] / 255,
    b: col[2] / 255,
    rough: 0.88 + fine * 0.08,
    h: grain * 0.5 + fine * 0.5,
  };
}

function ropeSampler(u: number, v: number): SurfaceSample {
  const twist = Math.sin((u * 14 + v * 4) * Math.PI * 2) * 0.5 + 0.5;
  const n = fbm(u, v, 30, 2);
  let col = mixRgb([104, 89, 58], [136, 118, 80], twist * 0.7 + n * 0.3);
  col = mixRgb(col, [70, 60, 40], n * 0.25);
  return { r: col[0] / 255, g: col[1] / 255, b: col[2] / 255, rough: 0.92, h: twist * 0.8 + n * 0.2 };
}

function bakeSurface(
  THREE: ThreeModule,
  key: string,
  sampler: SurfaceSampler,
  bump: number,
  size: number,
): SurfaceV2 {
  const cached = v2Cache.get(key);
  if (cached) return cached;
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = size;
  colorCanvas.height = size;
  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = size;
  roughCanvas.height = size;
  const normalCanvas = document.createElement("canvas");
  normalCanvas.width = size;
  normalCanvas.height = size;
  const colorCtx = colorCanvas.getContext("2d");
  const roughCtx = roughCanvas.getContext("2d");
  const normalCtx = normalCanvas.getContext("2d");
  if (colorCtx === null || roughCtx === null || normalCtx === null) throw new Error("无法创建材质画布");
  const colorImage = colorCtx.createImageData(size, size);
  const roughImage = roughCtx.createImageData(size, size);
  const normalImage = normalCtx.createImageData(size, size);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const sample = sampler(x / size, y / size);
      height[index] = sample.h;
      const offset = index * 4;
      colorImage.data[offset] = clamp255(sample.r * 255);
      colorImage.data[offset + 1] = clamp255(sample.g * 255);
      colorImage.data[offset + 2] = clamp255(sample.b * 255);
      colorImage.data[offset + 3] = 255;
      const rough = clamp255(sample.rough * 255);
      roughImage.data[offset] = rough;
      roughImage.data[offset + 1] = rough;
      roughImage.data[offset + 2] = rough;
      roughImage.data[offset + 3] = 255;
    }
  }
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const left = (x - 1 + size) % size;
      const right = (x + 1) % size;
      const up = (y - 1 + size) % size;
      const down = (y + 1) % size;
      const nx = (height[y * size + left] - height[y * size + right]) * bump;
      const ny = (height[down * size + x] - height[up * size + x]) * bump;
      const length = Math.sqrt(nx * nx + ny * ny + 1);
      const offset = (y * size + x) * 4;
      normalImage.data[offset] = clamp255((nx / length) * 0.5 * 255 + 127.5);
      normalImage.data[offset + 1] = clamp255((ny / length) * 0.5 * 255 + 127.5);
      normalImage.data[offset + 2] = clamp255((1 / length) * 0.5 * 255 + 127.5);
      normalImage.data[offset + 3] = 255;
    }
  }
  colorCtx.putImageData(colorImage, 0, 0);
  roughCtx.putImageData(roughImage, 0, 0);
  normalCtx.putImageData(normalImage, 0, 0);
  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const rough = new THREE.CanvasTexture(roughCanvas);
  rough.anisotropy = 4;
  const normal = new THREE.CanvasTexture(normalCanvas);
  normal.anisotropy = 4;
  const made = { map, rough, normal };
  v2Cache.set(key, made);
  return made;
}

function v2Material(THREE: ThreeModule, textures: SurfaceV2, metalness: number, normalScale: number): any {
  return new THREE.MeshStandardMaterial({
    map: textures.map,
    roughnessMap: textures.rough,
    normalMap: textures.normal,
    normalScale: new THREE.Vector2(normalScale, normalScale),
    roughness: 1,
    metalness,
  });
}

/** 全场共用的一套材质：锈迹与掉漆沿用第二版已验收的烘焙效果 */
export function createMaterials(THREE: ThreeModule): Record<string, any> {
  const iron = bakeSurface(THREE, "v2-iron", ironSampler, 6, 512);
  const steel = bakeSurface(THREE, "v2-steel", steelSampler, 2.4, 256);
  const brass = bakeSurface(THREE, "v2-brass", brassSampler, 2.6, 256);
  const red = bakeSurface(THREE, "v2-red", paintSampler([85, 24, 14], [113, 36, 23]), 4, 512);
  const blue = bakeSurface(THREE, "v2-blue", paintSampler([19, 39, 71], [31, 61, 107]), 4, 512);
  const olive = bakeSurface(THREE, "v2-olive", oliveSampler, 3, 256);
  const wood = bakeSurface(THREE, "v2-wood", woodSampler, 3.4, 256);
  const rope = bakeSurface(THREE, "v2-rope", ropeSampler, 3.2, 256);
  return {
    iron: v2Material(THREE, iron, 0.56, 1.05),
    steel: v2Material(THREE, steel, 0.78, 0.85),
    brass: v2Material(THREE, brass, 0.86, 0.7),
    red: v2Material(THREE, red, 0.04, 0.42),
    blue: v2Material(THREE, blue, 0.04, 0.42),
    olive: v2Material(THREE, olive, 0.06, 0.9),
    wood: v2Material(THREE, wood, 0.02, 0.75),
    rope: v2Material(THREE, rope, 0, 0.9),
    dark: new THREE.MeshStandardMaterial({ color: 0x2a2c2b, roughness: 0.7, metalness: 0.4 }),
    highlight: new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.92 }),
    ink: new THREE.MeshBasicMaterial({ color: 0x3a332b }),
    gloss: new THREE.MeshStandardMaterial({ color: 0x1b1d1c, roughness: 0.25, metalness: 0.8 }),
  };
}
