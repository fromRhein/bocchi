/** 3D 棋盘场景：正上方全瞰起手，可缩放（放大降俯角），缩小后可平移 */
import type { BoardModel, Key } from "./board3d";
import { CELL, cellAt, keyOf, parseKey, worldOf } from "./board3d";
import type { PieceFactory } from "./pieces3d";
import { createPieceFactory } from "./pieces3d";
import { arrowShape, box, extrudeLying, yawForDelta } from "./kit3d";
import { createFx3D } from "./fx3d";
import { boardTexture, createMaterials, dashTexture, groundMacroTexture, groundTexture } from "./tex3d";
import { loadThree } from "./three-loader";

type ThreeModule = Record<string, any>;

export interface SceneCallbacks {
  onCell?: (key: Key) => void;
  onArrow?: (value: string) => void;
  onCancel?: () => void;
  /** 鼠标划过棋盘时报告格子；移出棋盘报告 null。用于联机对手光标。 */
  onHoverCell?: (key: Key | null) => void;
}

/** 右侧/底部浮层占用的屏幕像素；棋盘会避开这些区域 */
export interface SceneOptions {
  insetRight?: () => number;
  insetBottom?: () => number;
  /** 原生浮层：平移时镜头不越过棋盘边缘，避免棋盘整体移出画面 */
  clampPanToBoard?: boolean;
}

export interface SceneHandle {
  canvas: HTMLCanvasElement;
  render: (model: BoardModel) => void;
  resize: () => void;
  /** 教学提示占用的顶部像素；棋盘缩进到提示下方 */
  setTopInset: (pixels: number) => void;
  destroy: () => void;
  info: () => Record<string, any>;
  /** 棋盘格中心在页面上的坐标，仅用于自动化验证 */
  screenOf: (key: Key) => { x: number; y: number } | null;
}

interface PickInfo {
  kind: "arrow" | "cancel";
  value: string;
}

const FOV = 34;
const MIN_T = 0;
const MAX_T = 1;
/** 首屏给棋盘外留出的呼吸空间，让一圈战场背景可见 */
const INITIAL_FIT_PADDING = 1.26;

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

export async function mountScene3D(
  host: HTMLElement,
  initial: BoardModel,
  callbacks: SceneCallbacks,
  options: SceneOptions = {},
): Promise<SceneHandle> {
  const THREE = (await loadThree()) as ThreeModule;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.85;
  if ("outputColorSpace" in renderer && THREE.SRGBColorSpace) renderer.outputColorSpace = THREE.SRGBColorSpace;
  else if (THREE.sRGBEncoding !== undefined) renderer.outputEncoding = THREE.sRGBEncoding;

  const canvas = renderer.domElement;
  canvas.style.position = "absolute";
  canvas.style.inset = "0";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.display = "block";
  canvas.style.touchAction = "none";
  canvas.style.cursor = "grab";
  // 不在 3D 挂载时给 host 写内联 position：会覆盖 .app.use-3d 的全屏绝对定位，手机上把棋盘压进 68dvh
  host.append(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x090b0d);
  scene.fog = new THREE.FogExp2(0x090b0d, 0.0045);

  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 400);
  camera.up.set(0, 0, -1);

  const lights = new THREE.Group();
  scene.add(lights);
  const hemi = new THREE.HemisphereLight(0x93a3b4, 0x1b140e, 0.36);
  lights.add(hemi);
  const key = new THREE.DirectionalLight(0xffe2b8, 1.55);
  key.position.set(18, 30, 10);
  key.castShadow = true;
  key.shadow.mapSize.width = 2048;
  key.shadow.mapSize.height = 2048;
  key.shadow.bias = -0.0008;
  lights.add(key);
  const rim = new THREE.DirectionalLight(0x83a8ce, 0.9);
  rim.position.set(-26, 18, -18);
  lights.add(rim);
  const fill = new THREE.DirectionalLight(0x6d7f92, 0.18);
  fill.position.set(8, 10, 30);
  lights.add(fill);

  const boardGroup = new THREE.Group();
  const pieceGroup = new THREE.Group();
  const overlayGroup = new THREE.Group();
  const arrowGroup = new THREE.Group();
  // 鼠标悬停格：单独一个组，移动位置即可，不参与每次覆盖层重建
  const hoverGroup = new THREE.Group();
  hoverGroup.visible = false;
  const hoverFillGeometry = new THREE.PlaneGeometry(2.88, 2.88);
  hoverFillGeometry.rotateX(-Math.PI / 2);
  const hoverFill = new THREE.Mesh(
    hoverFillGeometry,
    new THREE.MeshBasicMaterial({
      color: 0xffefc2,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  hoverFill.position.y = 0.2;
  hoverFill.renderOrder = 4;
  const hoverBorderGeometry = new THREE.BufferGeometry();
  const hoverHalf = 1.42;
  hoverBorderGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        -hoverHalf, 0, -hoverHalf, hoverHalf, 0, -hoverHalf,
        hoverHalf, 0, -hoverHalf, hoverHalf, 0, hoverHalf,
        hoverHalf, 0, hoverHalf, -hoverHalf, 0, hoverHalf,
        -hoverHalf, 0, hoverHalf, -hoverHalf, 0, -hoverHalf,
      ],
      3,
    ),
  );
  const hoverBorder = new THREE.LineSegments(
    hoverBorderGeometry,
    new THREE.LineBasicMaterial({ color: 0xffd58a, transparent: true, opacity: 0.9, depthWrite: false }),
  );
  hoverBorder.position.y = 0.21;
  hoverGroup.add(hoverFill, hoverBorder);
  scene.add(boardGroup, pieceGroup, overlayGroup, arrowGroup, hoverGroup);

  const materials = createMaterials(THREE);
  const factory: PieceFactory = createPieceFactory(THREE, materials);
  const fx = createFx3D(THREE, scene, (key, rows, cols) => worldOf(rows, cols, key));
  const groundMaterial = new THREE.MeshStandardMaterial({ color: 0x2f2b23, roughness: 1, metalness: 0 });
  let groundMacro: any = null;
  // Three r147 的 map_fragment 使用 vUv；把一张唯一的低频焦土图叠在重复细节之上
  groundMaterial.onBeforeCompile = (shader: any) => {
    shader.uniforms.groundMacro = { value: groundMacro };
    groundMaterial.userData.shader = shader;
    shader.fragmentShader = "uniform sampler2D groundMacro;\n" + shader.fragmentShader.replace(
      "#include <map_fragment>",
      `#include <map_fragment>
      float macroGround = texture2D(groundMacro, vUv).r;
      diffuseColor.rgb *= 0.58 + macroGround * 0.86;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.14, 1.04, 0.86), smoothstep(0.40, 0.78, macroGround));`,
    );
  };
  groundMaterial.customProgramCacheKey = () => "ground-macro-r39";
  const rimMaterial = new THREE.MeshStandardMaterial({ color: 0x241d16, roughness: 0.88, metalness: 0.04 });
  const flatCache = new Map<string, any>();
  const stripeCache = new Map<string, any>();
  const linkAssets = new Map<string, any>();
  const jobBars = new Map<string, { fill: any; width: number }>();
  const cooldownBars = new Map<string, { fill: any; width: number }>();
  const readyDots: any[] = [];
  const billboards: any[] = [];
  const pickables: any[] = [];
  let hovered: any = null;

  function flat(color: number, opacity: number): any {
    const cacheKey = color + ":" + opacity;
    const found = flatCache.get(cacheKey);
    if (found !== undefined) return found;
    const made = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    flatCache.set(cacheKey, made);
    return made;
  }

  function groundPlane(width: number, depth: number, color: number, opacity: number, y: number, x = 0, z = 0): any {
    const geometry = new THREE.PlaneGeometry(width, depth);
    geometry.rotateX(-Math.PI / 2);
    const item = new THREE.Mesh(geometry, flat(color, opacity));
    item.position.set(x, y, z);
    item.renderOrder = 2;
    return item;
  }

  function stripeMaterial(color: number, angle: number, opacity: number): any {
    const cacheKey = "stripe:" + color + ":" + angle + ":" + opacity;
    const found = stripeCache.get(cacheKey);
    if (found !== undefined) return found;
    const size = 128;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new Error("无法创建范围条纹画布");
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = "#" + color.toString(16).padStart(6, "0");
    ctx.translate(size / 2, size / 2);
    ctx.rotate(angle);
    for (let offset = -size; offset <= size; offset += 22) {
      ctx.fillRect(offset, -size, 6, size * 2);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const made = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    stripeCache.set(cacheKey, made);
    return made;
  }

  function zoneBorder(cells: Key[], color: number, opacity: number, y: number): any {
    const visible = new Set(cells);
    const points: number[] = [];
    const half = 1.47;
    for (const key of visible) {
      const { row, col } = parseKey(key);
      const pos = worldOf(model.rows, model.cols, key);
      if (!visible.has(keyOf(row - 1, col))) {
        points.push(pos.x - half, y, pos.z - half, pos.x + half, y, pos.z - half);
      }
      if (!visible.has(keyOf(row + 1, col))) {
        points.push(pos.x - half, y, pos.z + half, pos.x + half, y, pos.z + half);
      }
      if (!visible.has(keyOf(row, col - 1))) {
        points.push(pos.x - half, y, pos.z - half, pos.x - half, y, pos.z + half);
      }
      if (!visible.has(keyOf(row, col + 1))) {
        points.push(pos.x + half, y, pos.z - half, pos.x + half, y, pos.z + half);
      }
    }
    if (points.length === 0) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    const line = new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthWrite: false,
      }),
    );
    line.renderOrder = 3;
    return line;
  }

  function ringAt(key: Key, radius: number, tube: number, color: number, opacity: number, y: number): any {
    const geometry = new THREE.TorusGeometry(radius, tube, 10, 48);
    geometry.rotateX(-Math.PI / 2);
    const pos = worldOf(model.rows, model.cols, key);
    const item = new THREE.Mesh(geometry, flat(color, opacity));
    item.position.set(pos.x, y, pos.z);
    item.renderOrder = 4;
    return item;
  }

  function clear(group: any): void {
    while (group.children.length > 0) group.remove(group.children[0]);
  }

  let model: BoardModel = initial;
  let builtRows = 0;
  let builtCols = 0;
  let aspect = 1;
  let hostWidth = 1;
  let hostHeight = 1;
  let fit = 100;
  let topInset = 0;
  let panX = 0;
  let panZ = 0;
  let t = MIN_T;
  let targetT = MIN_T;
  let disposed = false;
  let signature = "";
  let pieceSignature = "";
  /** 补给线流动相位，重建覆盖层时继续沿用，避免点击时虚线跳回起点 */
  let linkPhase = 0;
  let pieceBuilds = 0;
  let overlayBuilds = 0;
  let frame = 0;

  /** 给棋盘让出右侧毛玻璃栏和手机底部抽屉，像素值由视图层提供 */
  function hudInsetRight(): number {
    return clamp(options.insetRight?.() ?? 0, 0, Math.max(0, hostWidth * 0.45));
  }

  function hudInsetBottom(): number {
    return clamp(options.insetBottom?.() ?? 0, 0, Math.max(0, hostHeight * 0.55));
  }

  /** 把棋盘完整塞进未被 HUD 遮住的区域，同时保持正上方全瞰 */
  function fitDistance(): number {
    const usableWidth = Math.max(220, hostWidth - hudInsetRight());
    const usableHeight = Math.max(200, hostHeight - hudInsetBottom() - topInset);
    const tan = Math.tan((FOV * Math.PI) / 360);
    const fitted = Math.max(
      ((builtCols * CELL) / 2 + 1.7) * hostHeight / (tan * usableWidth),
      ((builtRows * CELL) / 2 + 1.7) * hostHeight / (tan * usableHeight),
    );
    return fitted * INITIAL_FIT_PADDING;
  }

  /** 战场外围：沙袋、铁丝网、烧焦树桩、弹药箱与弹壳 */
  function addBattlefieldProps(width: number, depth: number): void {
    // 旧版外围是一圈纯色圆盘，远看像渲染错误的棕色圆；氛围交给地面焦土、余烬与实战爆炸痕

    const bagGeometry = new THREE.SphereGeometry(0.42, 8, 6);
    const bagMaterial = new THREE.MeshStandardMaterial({ color: 0x4c422f, roughness: 0.98, metalness: 0 });
    const addBag = (x: number, z: number, angle: number): void => {
      const bag = new THREE.Mesh(bagGeometry, bagMaterial);
      bag.position.set(x, -0.18, z);
      bag.scale.set(1.18, 0.62, 0.8);
      bag.rotation.y = angle;
      bag.castShadow = true;
      bag.receiveShadow = true;
      boardGroup.add(bag);
    };
    for (let i = 0; i < 8; i += 1) {
      const t = i / 7 - 0.5;
      addBag(t * (width + 0.5), depth / 2 + 0.85, Math.random() * 0.4);
      addBag(t * (width + 0.5), -depth / 2 - 0.85, Math.random() * 0.4);
      addBag(width / 2 + 0.85, t * (depth + 0.5), Math.PI / 2 + Math.random() * 0.4);
      addBag(-width / 2 - 0.85, t * (depth + 0.5), Math.PI / 2 + Math.random() * 0.4);
    }

    const postGeometry = new THREE.CylinderGeometry(0.07, 0.1, 1.5, 6);
    const postMaterial = new THREE.MeshStandardMaterial({ color: 0x31281d, roughness: 0.96, metalness: 0.02 });
    // 铁丝网贴着棋盘边缘，缩远视角时不再向战场外多延伸一圈
    const wireInset = 0.55;
    const wireMaterial = new THREE.LineBasicMaterial({ color: 0x625846, transparent: true, opacity: 0.4 });
    const wireSides: Array<[number, number, number, number]> = [
      [-width / 2 - wireInset, -depth / 2 - wireInset, width / 2 + wireInset, -depth / 2 - wireInset],
      [-width / 2 - wireInset, depth / 2 + wireInset, width / 2 + wireInset, depth / 2 + wireInset],
      [-width / 2 - wireInset, -depth / 2 - wireInset, -width / 2 - wireInset, depth / 2 + wireInset],
      [width / 2 + wireInset, -depth / 2 - wireInset, width / 2 + wireInset, depth / 2 + wireInset],
    ];
    for (const side of wireSides) {
      const posts: any[] = [];
      for (let i = 0; i <= 5; i += 1) {
        const t = i / 5;
        const x = side[0] + (side[2] - side[0]) * t;
        const z = side[1] + (side[3] - side[1]) * t;
        const post = new THREE.Mesh(postGeometry, postMaterial);
        post.position.set(x, 0.29, z);
        post.castShadow = true;
        boardGroup.add(post);
        posts.push(new THREE.Vector3(x, 0, z));
      }
      for (const height of [0.62, 1.02]) {
        const points: any[] = [];
        for (let i = 0; i < posts.length; i += 1) {
          for (let k = 0; k < 4; k += 1) {
            const t = Math.min(1, (i + k / 4) / (posts.length - 1));
            const x = side[0] + (side[2] - side[0]) * t;
            const z = side[1] + (side[3] - side[1]) * t;
            points.push(new THREE.Vector3(x, height - Math.sin(t * Math.PI * 5) * 0.045, z));
          }
        }
        const geometry = new THREE.BufferGeometry().setFromPoints(points);
        boardGroup.add(new THREE.Line(geometry, wireMaterial));
      }
    }

    const trunkMaterial = new THREE.MeshStandardMaterial({ color: 0x241e17, roughness: 0.98, metalness: 0 });
    for (let i = 0; i < 6; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.max(width, depth) * 0.5 + 7 + Math.random() * 12;
      const height = 2.4 + Math.random() * 2.8;
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.22, height, 7), trunkMaterial);
      trunk.position.set(Math.cos(angle) * radius, height / 2 - 0.44, Math.sin(angle) * radius);
      trunk.rotation.z = (Math.random() - 0.5) * 0.45;
      trunk.rotation.x = (Math.random() - 0.5) * 0.25;
      trunk.castShadow = true;
      boardGroup.add(trunk);
    }

    const crateMaterial = new THREE.MeshStandardMaterial({ color: 0x5c4328, roughness: 0.9, metalness: 0.02 });
    for (let i = 0; i < 5; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.max(width, depth) * 0.5 + 4.5 + Math.random() * 10;
      const crate = new THREE.Mesh(new THREE.BoxGeometry(0.75 + Math.random() * 0.4, 0.5, 0.62), crateMaterial);
      crate.position.set(Math.cos(angle) * radius, -0.2, Math.sin(angle) * radius);
      crate.rotation.y = Math.random() * Math.PI;
      crate.castShadow = true;
      crate.receiveShadow = true;
      boardGroup.add(crate);
    }

    const shellGeometry = new THREE.CylinderGeometry(0.035, 0.035, 0.18, 8);
    for (let i = 0; i < 26; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.max(width, depth) * 0.5 + 2.5 + Math.random() * 8;
      const shell = new THREE.Mesh(shellGeometry, materials.brass);
      shell.position.set(Math.cos(angle) * radius, -0.43, Math.sin(angle) * radius);
      shell.rotation.z = Math.PI / 2;
      shell.rotation.y = Math.random() * Math.PI;
      boardGroup.add(shell);
    }
  }

  function buildBoard(rows: number, cols: number): void {
    clear(boardGroup);
    const width = cols * CELL;
    const depth = rows * CELL;
    const boardMap = boardTexture(THREE).clone();
    boardMap.needsUpdate = true;
    boardMap.wrapS = THREE.RepeatWrapping;
    boardMap.wrapT = THREE.RepeatWrapping;
    boardMap.repeat.set(cols, rows);
    boardMap.anisotropy = 8;
    const boardMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width, depth),
      new THREE.MeshStandardMaterial({ map: boardMap, color: 0xa9a28c, roughness: 1, metalness: 0 }),
    );
    boardMesh.rotation.x = -Math.PI / 2;
    boardMesh.position.y = 0;
    boardMesh.receiveShadow = true;
    boardGroup.add(boardMesh);

    const rim = new THREE.Mesh(new THREE.BoxGeometry(width + 1.0, 0.46, depth + 1.0), rimMaterial);
    rim.position.y = -0.24;
    rim.receiveShadow = true;
    rim.castShadow = true;
    boardGroup.add(rim);

    const groundMap = groundTexture(THREE).clone();
    groundMap.needsUpdate = true;
    groundMap.wrapS = THREE.RepeatWrapping;
    groundMap.wrapT = THREE.RepeatWrapping;
    groundMap.repeat.set(18, 18);
    groundMap.anisotropy = 8;
    groundMaterial.map = groundMap;
    groundMacro = groundMacroTexture(THREE);
    if (groundMaterial.userData.shader) groundMaterial.userData.shader.uniforms.groundMacro.value = groundMacro;
    groundMaterial.needsUpdate = true;
    const table = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), groundMaterial);
    table.rotation.x = -Math.PI / 2;
    table.position.y = -0.46;
    table.receiveShadow = true;
    boardGroup.add(table);

    addBattlefieldProps(width, depth);
    fx.atmosphere(rows, cols);

    key.shadow.camera.left = -Math.max(width, depth) * 0.9 - 8;
    key.shadow.camera.right = Math.max(width, depth) * 0.9 + 8;
    key.shadow.camera.top = Math.max(width, depth) * 0.9 + 8;
    key.shadow.camera.bottom = -Math.max(width, depth) * 0.9 - 8;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 160;
    key.shadow.camera.updateProjectionMatrix();

    builtRows = rows;
    builtCols = cols;
    fit = fitDistance();
  }

  function railwayConnections(key: Key, set: Set<string>): { n: boolean; e: boolean; s: boolean; w: boolean } {
    const cell = parseKey(key);
    return {
      n: set.has(keyOf(cell.row - 1, cell.col)),
      e: set.has(keyOf(cell.row, cell.col + 1)),
      s: set.has(keyOf(cell.row + 1, cell.col)),
      w: set.has(keyOf(cell.row, cell.col - 1)),
    };
  }

  function buildStatic(next: BoardModel, rebuildPieces = true): void {
    const fogged = new Set(next.fogged);

    // 棋子/铁路/毒气变化才重建棋子层；选中、提示、范围等点击态只刷新覆盖层
    if (rebuildPieces) {
      clear(pieceGroup);
      pieceBuilds += 1;
      const rail = new Set(next.railway);

      for (const piece of next.pieces) {
        if (fogged.has(piece.key)) continue;
        const group = factory.build({
          type: piece.type,
          owner: piece.owner,
          orientation: piece.orientation,
          facing: piece.facing,
          hp: piece.hp,
          serial: piece.serial,
          expanded: piece.expanded,
          base: piece.base,
        });
        const pos = worldOf(next.rows, next.cols, piece.key);
        group.position.set(pos.x, 0.02, pos.z);
        if (piece.cutoff) {
          group.traverse((child: any) => {
            if (child.isMesh === true && child.material && child.material.color) {
              const cloned = child.material.clone();
              cloned.color.setHex(0x8d9490);
              cloned.roughness = 0.92;
              child.material = cloned;
            }
          });
        }
        pieceGroup.add(group);
      }

      for (const key of next.railway) {
        if (fogged.has(key)) continue;
        const group = factory.railway(railwayConnections(key, rail));
        const pos = worldOf(next.rows, next.cols, key);
        group.position.set(pos.x, 0.02, pos.z);
        pieceGroup.add(group);
      }

      fx.setGas(next.gasFilled.filter((key) => !fogged.has(key)), next.rows, next.cols);
    }

    clear(overlayGroup);
    clear(arrowGroup);
    if (next.tutorialCell !== null && !fogged.has(next.tutorialCell)) {
      const pos = worldOf(next.rows, next.cols, next.tutorialCell);
      const fill = groundPlane(2.9, 2.9, 0xffd76a, 0.2, 0.225, pos.x, pos.z);
      fill.renderOrder = 5;
      overlayGroup.add(fill);
      const ring = ringAt(next.tutorialCell, 1.16, 0.1, 0xffe08a, 0.95, 0.3);
      ring.renderOrder = 6;
      overlayGroup.add(ring);
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as Array<[number, number]>) {
        const marker = groundPlane(0.62, 0.12, 0xfff0b8, 0.9, 0.31, pos.x + sx * 1.08, pos.z + sz * 1.08);
        marker.rotation.y = Math.PI / 2;
        marker.renderOrder = 6;
        overlayGroup.add(marker);
      }
    }
    pickables.length = 0;
    readyDots.length = 0;
    billboards.length = 0;
    jobBars.clear();
    cooldownBars.clear();
    overlayBuilds += 1;

    const zones: Array<{
      cells: Key[];
      color: number;
      fill: number;
      border: number;
      angle: number | null;
    }> = [
      { cells: next.protectionRed, color: 0x9a3b30, fill: 0.17, border: 0.58, angle: null },
      { cells: next.protectionBlue, color: 0x2f5c99, fill: 0.17, border: 0.58, angle: null },
      { cells: next.fireRed, color: 0xc0392b, fill: 0.64, border: 0.55, angle: Math.PI / 4 },
      { cells: next.fireBlue, color: 0x2c5fd0, fill: 0.64, border: 0.55, angle: Math.PI / 4 },
      { cells: next.gasZone, color: 0x2f9448, fill: 0.62, border: 0.55, angle: -Math.PI / 4 },
    ];
    for (const zone of zones) {
      const visible = zone.cells.filter((key) => !fogged.has(key));
      if (visible.length === 0) continue;
      for (const key of visible) {
        const pos = worldOf(next.rows, next.cols, key);
        const item =
          zone.angle === null
            ? groundPlane(2.94, 2.94, zone.color, zone.fill, 0.04)
            : new THREE.Mesh(
                (() => {
                  const geometry = new THREE.PlaneGeometry(2.94, 2.94);
                  geometry.rotateX(-Math.PI / 2);
                  return geometry;
                })(),
                stripeMaterial(zone.color, zone.angle, zone.fill),
              );
        item.position.set(pos.x, 0.04, pos.z);
        item.renderOrder = 2;
        overlayGroup.add(item);
      }
      const border = zoneBorder(visible, zone.color, zone.border, 0.065);
      if (border !== null) overlayGroup.add(border);
    }

    // 可放置提示：金色斜线阴影浮在铁路之上，不再用圆点
    const hintKeys = next.hints.filter((key) => !fogged.has(key));
    for (const key of hintKeys) {
      const pos = worldOf(next.rows, next.cols, key);
      const geometry = new THREE.PlaneGeometry(2.92, 2.92);
      geometry.rotateX(-Math.PI / 2);
      const item = new THREE.Mesh(geometry, stripeMaterial(0xf0c25c, Math.PI * 0.75, 0.44));
      item.position.set(pos.x, 0.24, pos.z);
      item.renderOrder = 4;
      overlayGroup.add(item);
    }
    const hintBorder = zoneBorder(hintKeys, 0xf0c25c, 0.72, 0.25);
    if (hintBorder !== null) overlayGroup.add(hintBorder);

    // 瞄准候选：红色斜线阴影，同样高于铁路
    const targetKeys = next.targets.filter((key) => !fogged.has(key));
    for (const key of targetKeys) {
      const pos = worldOf(next.rows, next.cols, key);
      const geometry = new THREE.PlaneGeometry(2.92, 2.92);
      geometry.rotateX(-Math.PI / 2);
      const item = new THREE.Mesh(geometry, stripeMaterial(0xe4553c, -Math.PI * 0.25, 0.5));
      item.position.set(pos.x, 0.245, pos.z);
      item.renderOrder = 4;
      overlayGroup.add(item);
    }
    const targetBorder = zoneBorder(targetKeys, 0xe4553c, 0.8, 0.255);
    if (targetBorder !== null) overlayGroup.add(targetBorder);

    if (next.selected !== null) overlayGroup.add(ringAt(next.selected, 0.96, 0.05, 0xfff3c4, 0.9, 0.085));
    if (next.picked !== null) overlayGroup.add(ringAt(next.picked, 0.98, 0.06, 0xffffff, 0.95, 0.09));
    if (next.aim !== null) overlayGroup.add(ringAt(next.aim, 0.55, 0.05, 0xffd34a, 0.95, 0.09));
    if (next.moving !== null) overlayGroup.add(ringAt(next.moving, 0.7, 0.05, 0xffd34a, 0.9, 0.09));

    for (const key of next.ready) {
      const pos = worldOf(next.rows, next.cols, key);
      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.13, 14, 12),
        new THREE.MeshBasicMaterial({ color: 0xffdd6a }),
      );
      sphere.position.set(pos.x + 0.72, 1.32, pos.z - 0.72);
      sphere.renderOrder = 5;
      overlayGroup.add(sphere);
      readyDots.push(sphere);
    }

    for (const link of next.links) {
      if (link.player !== next.viewer && next.viewer !== null) continue;
      const from = worldOf(next.rows, next.cols, link.from);
      const to = worldOf(next.rows, next.cols, link.to);
      const dx = to.x - from.x;
      const dz = to.z - from.z;
      const length = Math.hypot(dx, dz);
      if (length < 0.01) continue;
      const assetKey = link.player + ":" + link.kind;
      let asset = linkAssets.get(assetKey);
      if (asset === undefined) {
        const texture = dashTexture(THREE, link.player === "red" ? "#e3482f" : "#3d78e6").clone();
        texture.needsUpdate = true;
        texture.wrapS = THREE.RepeatWrapping;
        texture.repeat.set(1, 1);
        const material = new THREE.MeshBasicMaterial({
          map: texture,
          transparent: true,
          opacity: 0.96,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        asset = { texture, material };
        linkAssets.set(assetKey, asset);
      }
      const repeat = Math.max(1, length / 1.2);
      const geometry = new THREE.PlaneGeometry(length, 0.4);
      geometry.rotateX(-Math.PI / 2);
      const item = new THREE.Mesh(geometry, asset.material);
      const materialCopy = asset.material.clone();
      materialCopy.map = asset.texture.clone();
      materialCopy.map.needsUpdate = true;
      materialCopy.map.repeat.set(repeat, 1);
      // 相位跨重建保留，点击选中时补给线不会跳回起点
      materialCopy.map.offset.x = -linkPhase;
      item.material = materialCopy;
      item.position.set((from.x + to.x) / 2, 0.42, (from.z + to.z) / 2);
      item.rotation.y = -Math.atan2(dz, dx);
      item.renderOrder = 6;
      item.userData.flow = { texture: materialCopy.map, repeat };
      overlayGroup.add(item);
      billboards.push(item);
    }

    for (const job of next.jobs) {
      const pos = worldOf(next.rows, next.cols, job.key);
      const group = new THREE.Group();
      group.position.set(pos.x, 1.5, pos.z);
      const back = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.18), flat(0x1c1e1c, 0.85));
      group.add(back);
      const fill = new THREE.Mesh(
        new THREE.PlaneGeometry(1.5, 0.1),
        new THREE.MeshBasicMaterial({ color: job.owner === "red" ? 0xd0483a : 0x3d6fc0 }),
      );
      fill.position.z = 0.01;
      group.add(fill);
      overlayGroup.add(group);
      jobBars.set(job.key, { fill, width: 1.5 });
      billboards.push(group);
    }

    for (const [key, fraction] of Object.entries(next.cooldowns)) {
      if (fraction <= 0.01) continue;
      const pos = worldOf(next.rows, next.cols, key);
      const group = new THREE.Group();
      group.position.set(pos.x, 1.34, pos.z);
      const back = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.14), flat(0x1c1e1c, 0.8));
      group.add(back);
      const fill = new THREE.Mesh(
        new THREE.PlaneGeometry(1.4, 0.08),
        new THREE.MeshBasicMaterial({ color: 0x2f8f4e }),
      );
      fill.position.z = 0.01;
      group.add(fill);
      overlayGroup.add(group);
      cooldownBars.set(key, { fill, width: 1.4 });
      billboards.push(group);
    }

    fx.setFog(next.fogged, next.rows, next.cols);

    for (const arrow of next.arrows) {
      const anchor = worldOf(next.rows, next.cols, arrow.anchor);
      const x = anchor.x + arrow.dc * CELL;
      const z = anchor.z + arrow.dr * CELL;
      if (arrow.value === "cancel") {
        const group = new THREE.Group();
        group.position.set(x, 0.62, z);
        const material = new THREE.MeshStandardMaterial({
          color: 0x2b2a26,
          roughness: 0.5,
          metalness: 0.2,
          emissive: 0x201a10,
        });
        for (const sign of [1, -1]) {
          const bar = box(THREE, 0.8, 0.09, 0.12, material);
          bar.rotation.y = sign * (Math.PI / 4);
          group.add(bar);
        }
        group.userData.pick = { kind: "cancel", value: "cancel" } as PickInfo;
        group.traverse((child: any) => {
          child.userData.pick = group.userData.pick;
          if (child.isMesh === true) pickables.push(child);
        });
        arrowGroup.add(group);
        continue;
      }
      const geometry = extrudeLying(THREE, arrowShape(THREE, 1.0, 0.6), 0.07, 0.012);
      const guided = next.tutorialArrow !== null && arrow.value === next.tutorialArrow;
      const material = new THREE.MeshStandardMaterial({
        color: guided ? 0xffffff : 0xe6c25a,
        roughness: guided ? 0.24 : 0.42,
        metalness: 0.28,
        emissive: guided ? 0xffc247 : 0x3f2f08,
        emissiveIntensity: guided ? 2.2 : 0.6,
      });
      const group = new THREE.Group();
      group.position.set(x, 0.62, z);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      group.add(mesh);
      group.rotation.y = yawForDelta(arrow.dr, arrow.dc);
      if (guided) group.scale.setScalar(1.3);
      const pick: PickInfo = { kind: "arrow", value: arrow.value };
      group.userData.pick = pick;
      mesh.userData.pick = pick;
      pickables.push(mesh);
      arrowGroup.add(group);
    }
  }

  function blastScale(type: string): number {
    if (type === "sapper") return 1.15;
    if (type === "infantry") return 0.9;
    if (type === "barrier") return 0.68;
    if (type === "fortress") return 0.8;
    return 1;
  }

  function findAttacker(next: BoardModel, targetKey: Key, targetOwner: "red" | "blue" | null): any {
    if (targetOwner === null) return null;
    const target = parseKey(targetKey);
    let best: any = null;
    let bestDistance = 99;
    for (const piece of next.pieces) {
      if (piece.type !== "artillery" || piece.owner === null || piece.owner === targetOwner) continue;
      const source = parseKey(piece.key);
      if (piece.orientation === "horizontal" && source.row !== target.row) continue;
      if (piece.orientation === "vertical" && source.col !== target.col) continue;
      const distance = Math.abs(source.row - target.row) + Math.abs(source.col - target.col);
      if (distance > 3 || distance >= bestDistance) continue;
      best = piece;
      bestDistance = distance;
    }
    return best;
  }

  function muzzleAt(next: BoardModel, attacker: any, targetKey: Key): void {
    if (attacker === null) return;
    const from = worldOf(next.rows, next.cols, attacker.key);
    const to = worldOf(next.rows, next.cols, targetKey);
    fx.muzzle(attacker.key, next.rows, next.cols, to.x - from.x, to.z - from.z);
    fx.tracer(attacker.key, targetKey, next.rows, next.cols, attacker.owner === "blue" ? "blue" : "red");
  }

  /** 不读取规则事件队列：直接对比前后快照，2D 状态变化即 3D 特效来源 */
  function spawnTransitions(previous: BoardModel, next: BoardModel): void {
    if (previous.rows !== next.rows || previous.cols !== next.cols) return;
    const previousFog = new Set(previous.fogged);
    const nextFog = new Set(next.fogged);
    const previousMap = new Map<Key, any>();
    for (const piece of previous.pieces) previousMap.set(piece.key, piece);
    const nextMap = new Map<Key, any>();
    for (const piece of next.pieces) nextMap.set(piece.key, piece);
    const added = next.pieces.filter((piece) => !previousMap.has(piece.key) && !previousFog.has(piece.key));
    const consumed = new Set<Key>();

    for (const [key, old] of previousMap) {
      if (nextMap.has(key) || nextFog.has(key)) continue;
      let movedTo: any = null;
      for (const candidate of added) {
        if (consumed.has(candidate.key) || candidate.type !== old.type || candidate.owner !== old.owner) continue;
        const a = parseKey(key);
        const b = parseKey(candidate.key);
        if (Math.abs(a.row - b.row) + Math.abs(a.col - b.col) <= 3) {
          movedTo = candidate;
          break;
        }
      }
      if (movedTo !== null) {
        consumed.add(movedTo.key);
        fx.dust(movedTo.key, next.rows, next.cols);
        continue;
      }
      fx.blast(key, next.rows, next.cols, blastScale(old.type));
      muzzleAt(next, findAttacker(next, key, old.owner), key);
    }

    for (const piece of next.pieces) {
      const old = previousMap.get(piece.key);
      if (old === undefined) {
        if (!consumed.has(piece.key) && !previousFog.has(piece.key)) fx.dust(piece.key, next.rows, next.cols);
        continue;
      }
      if (piece.hp < old.hp) {
        fx.impact(piece.key, next.rows, next.cols, blastScale(piece.type));
        muzzleAt(next, findAttacker(next, piece.key, piece.owner), piece.key);
      }
      if (piece.type === "fortress" && old.expanded !== true && piece.expanded === true) {
        fx.unfold(piece.key, next.rows, next.cols, piece.owner ?? "red");
      }
    }

    const previousGas = new Set(previous.gasFilled);
    const nextGas = new Set(next.gasFilled);
    let bursts = 0;
    for (const key of next.gasFilled) {
      if (previousGas.has(key) || previousFog.has(key)) continue;
      fx.gasBurst(key, next.rows, next.cols);
      bursts += 1;
      if (bursts >= 6) break;
    }
    let fades = 0;
    for (const key of previousGas) {
      if (nextGas.has(key) || nextFog.has(key)) continue;
      fx.gasBurst(key, next.rows, next.cols);
      fades += 1;
      if (fades >= 6) break;
    }

    const previousRail = new Set(previous.railway);
    let dusts = 0;
    for (const key of next.railway) {
      if (previousRail.has(key) || previousFog.has(key)) continue;
      fx.dust(key, next.rows, next.cols);
      dusts += 1;
      if (dusts >= 4) break;
    }
  }

  function signatureOf(next: BoardModel): string {
    return JSON.stringify([
      next.rows,
      next.cols,
      next.fog,
      next.viewer,
      next.pieces,
      next.railway,
      next.gasFilled,
      next.fogged,
      next.hints,
      next.targets,
      next.picked,
      next.selected,
      next.aim,
      next.moving,
      next.placing,
      next.placingType,
      next.turning,
      next.fireRed,
      next.fireBlue,
      next.gasZone,
      next.protectionRed,
      next.protectionBlue,
      next.ready,
      next.links,
      next.jobs,
      next.cooldowns,
      next.arrows,
      next.winner,
      next.tutorialCell,
      next.tutorialArrow,
    ]);
  }

  /** 只关心棋子世界本身；选中、提示、范围变化不应重建棋子 */
  function pieceSignatureOf(next: BoardModel): string {
    return JSON.stringify([next.rows, next.cols, next.pieces, next.railway, next.gasFilled, next.fogged]);
  }

  function updateCamera(): void {
    const size = renderer.getSize(new THREE.Vector2());
    aspect = size.width > 0 ? size.width / size.height : 1;
    camera.aspect = aspect;
    camera.fov = FOV;
    camera.updateProjectionMatrix();
    const dist = fit / (1 + t * 3.2);
    const elev = Math.PI / 2 - t * ((38 * Math.PI) / 180);
    const halfH = dist * Math.tan((FOV * Math.PI) / 360);
    const halfW = halfH * aspect;
    // 首屏棋盘居中于未被 HUD 和教学提示遮挡的区域
    const worldPerPixel = (2 * dist * Math.tan((FOV * Math.PI) / 360)) / Math.max(1, hostHeight);
    const shiftX = (hudInsetRight() / 2) * worldPerPixel;
    const shiftZ = ((hudInsetBottom() - topInset) / 2) * worldPerPixel;
    if (t <= 0.02) {
      panX = 0;
      panZ = 0;
    } else if (options.clampPanToBoard) {
      // 原生浮层：镜头中心收在棋盘内；最远处再让出四格，保证棋盘边缘和外围完整可见
      const boardHalfX = (model.cols * CELL) / 2;
      const boardHalfZ = (model.rows * CELL) / 2;
      const croppedX = boardHalfX - halfW;
      const croppedZ = boardHalfZ - halfH;
      const reveal = CELL * 4;
      const maxCenterX = croppedX > 0.01 ? croppedX + reveal : 0;
      const maxCenterZ = croppedZ > 0.01 ? croppedZ + reveal : 0;
      panX = clamp(panX, -maxCenterX - shiftX, maxCenterX - shiftX);
      panZ = clamp(panZ, -maxCenterZ - shiftZ, maxCenterZ - shiftZ);
    } else {
      const limitX = Math.max(0, (model.cols * CELL) / 2 + CELL * 0.2 - halfW * 0.72);
      const limitZ = Math.max(0, (model.rows * CELL) / 2 + CELL * 0.2 - halfH * 0.72);
      panX = clamp(panX, -limitX, limitX);
      panZ = clamp(panZ, -limitZ, limitZ);
    }
    camera.position.set(panX + shiftX, Math.sin(elev) * dist, panZ + shiftZ + Math.cos(elev) * dist);
    camera.up.set(0, 0, -1);
    camera.lookAt(panX + shiftX, 0, panZ + shiftZ);
  }

  function setTopInset(pixels: number): void {
    const next = clamp(pixels, 0, Math.max(0, hostHeight * 0.55));
    if (Math.abs(next - topInset) < 0.5) return;
    topInset = next;
    resize();
  }

  function resize(): void {
    const width = host.clientWidth || window.innerWidth;
    const height = host.clientHeight || window.innerHeight;
    hostWidth = width;
    hostHeight = height;
    renderer.setSize(width, height, false);
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    aspect = height > 0 ? width / height : 1;
    fit = fitDistance();
    updateCamera();
  }

  const pointerPositions = new Map<number, { x: number; y: number }>();
  let dragging = false;
  let moveDistance = 0;
  let downAt = 0;
  let lastX = 0;
  let lastY = 0;
  let pinchStart = 0;
  let pinchT0 = 0;

  function maybePick(clientX: number, clientY: number): void {
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    // 刚重建的箭头/棋子可能还没进入下一帧渲染，先刷新世界矩阵再求交
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(pickables, false);
    if (hits.length > 0) {
      const found = hits[0].object.userData.pick as PickInfo | undefined;
      if (found !== undefined) {
        if (found.kind === "cancel") callbacks.onCancel?.();
        else callbacks.onArrow?.(found.value);
        return;
      }
    }
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const point = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(plane, point) === null) return;
    const key = cellAt(model.rows, model.cols, point.x, point.z);
    if (key !== null) callbacks.onCell?.(key);
  }

  let hoveredCellKey: Key | null = null;

  function updateHover(clientX: number, clientY: number): void {
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(ndc, camera);
    // 先算指针所在的格子，通知外面（3D 下格子 DOM 被画布盖住，拿不到 pointerover）
    const hoverPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hoverPoint = new THREE.Vector3();
    let hoveredKey: Key | null = null;
    if (raycaster.ray.intersectPlane(hoverPlane, hoverPoint) !== null) {
      hoveredKey = cellAt(model.rows, model.cols, hoverPoint.x, hoverPoint.z);
    }
    if (hoveredKey !== hoveredCellKey) {
      hoveredCellKey = hoveredKey;
      callbacks.onHoverCell?.(hoveredKey);
    }
    // 悬停格高亮：跟着指针走，离开棋盘就隐藏
    if (hoveredKey === null) {
      hoverGroup.visible = false;
    } else {
      const pos = worldOf(model.rows, model.cols, hoveredKey);
      hoverGroup.position.set(pos.x, 0, pos.z);
      hoverGroup.visible = true;
    }
    const hits = raycaster.intersectObjects(pickables, false);
    const next = hits.length > 0 ? hits[0].object : null;
    if (hovered !== null && hovered !== next) hovered.scale.set(1, 1, 1);
    if (next !== null) {
      next.scale.set(1.12, 1.12, 1.12);
      canvas.style.cursor = "pointer";
    } else {
      canvas.style.cursor = "grab";
    }
    hovered = next;
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== undefined && event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    pointerPositions.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointerPositions.size === 1) {
      dragging = true;
      moveDistance = 0;
      downAt = performance.now();
      lastX = event.clientX;
      lastY = event.clientY;
      canvas.style.cursor = "grabbing";
    } else if (pointerPositions.size === 2) {
      const values = Array.from(pointerPositions.values());
      pinchStart = Math.hypot(values[0].x - values[1].x, values[0].y - values[1].y);
      pinchT0 = targetT;
      dragging = false;
    }
  }

  function onPointerMove(event: PointerEvent): void {
    const stored = pointerPositions.get(event.pointerId);
    if (stored === undefined) {
      updateHover(event.clientX, event.clientY);
      return;
    }
    stored.x = event.clientX;
    stored.y = event.clientY;
    if (pointerPositions.size >= 2 && pinchStart > 0) {
      const values = Array.from(pointerPositions.values());
      const distance = Math.hypot(values[0].x - values[1].x, values[0].y - values[1].y);
      targetT = clamp(pinchT0 + (distance / pinchStart - 1) * 0.9, MIN_T, MAX_T);
      return;
    }
    if (!dragging) return;
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    moveDistance += Math.abs(dx) + Math.abs(dy);
    if (targetT > 0.02) {
      const dist = fit / (1 + targetT * 3.2);
      const scale = (2 * dist * Math.tan((FOV * Math.PI) / 360)) / Math.max(1, host.clientHeight);
      panX -= dx * scale;
      panZ -= dy * scale;
    }
  }

  function onPointerUp(event: PointerEvent): void {
    const wasSingle = pointerPositions.size === 1;
    pointerPositions.delete(event.pointerId);
    if (pointerPositions.size === 0) {
      dragging = false;
      pinchStart = 0;
      canvas.style.cursor = "grab";
      if (wasSingle && moveDistance < 6 && performance.now() - downAt < 700) {
        maybePick(event.clientX, event.clientY);
      }
    } else if (pointerPositions.size === 1) {
      const values = Array.from(pointerPositions.values());
      lastX = values[0].x;
      lastY = values[0].y;
      dragging = true;
      moveDistance = 10;
      pinchStart = 0;
    }
  }

  function onWheel(event: WheelEvent): void {
    event.preventDefault();
    // 滚轮上推放大（deltaY<0 → t 增大），下推缩小
    targetT = clamp(targetT - event.deltaY * 0.00115, MIN_T, MAX_T);
  }

  const onPointerCancel = (event: PointerEvent): void => {
    pointerPositions.delete(event.pointerId);
    if (pointerPositions.size === 0) {
      dragging = false;
      pinchStart = 0;
      canvas.style.cursor = "grab";
    }
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerCancel);
  canvas.addEventListener("wheel", onWheel, { passive: false });

  const observer = new ResizeObserver(() => resize());

  let lastTime = performance.now();
  let elapsed = 0;

  function tick(now: number): void {
    if (disposed) return;
    frame = requestAnimationFrame(tick);
    const rawDelta = Math.max(0, (now - lastTime) / 1000);
    const delta = Math.min(0.05, rawDelta);
    lastTime = now;
    elapsed += delta;
    t += (targetT - t) * Math.min(1, delta * 9);
    updateCamera();
    fx.update(delta, rawDelta);
    linkPhase = (linkPhase + delta * 0.9) % 1;

    for (const item of billboards) {
      const flow = item.userData.flow;
      if (flow !== undefined) {
        flow.texture.offset.x = -linkPhase;
      } else {
        item.quaternion.copy(camera.quaternion);
      }
    }

    for (const sphere of readyDots) {
      const pulse = 1 + Math.sin(elapsed * 3.4) * 0.35;
      sphere.scale.set(pulse, pulse, pulse);
    }

    for (const job of model.jobs) {
      const bar = jobBars.get(job.key);
      if (bar === undefined) continue;
      const ratio = clamp(job.ratio, 0, 1);
      bar.fill.scale.x = Math.max(0.001, ratio);
      bar.fill.position.x = -(1 - ratio) * (bar.width / 2);
    }

    for (const [cellKey, fraction] of Object.entries(model.cooldowns)) {
      const bar = cooldownBars.get(cellKey);
      if (bar === undefined) continue;
      const ratio = clamp(fraction, 0, 1);
      bar.fill.scale.x = Math.max(0.001, ratio);
      bar.fill.position.x = -(1 - ratio) * (bar.width / 2);
    }

    renderer.render(scene, camera);
  }

  function render(next: BoardModel): void {
    const previous = model;
    const nextSignature = signatureOf(next);
    const nextPieceSignature = pieceSignatureOf(next);
    const changedSize = next.rows !== builtRows || next.cols !== builtCols;
    const rebuildPieces = changedSize || nextPieceSignature !== pieceSignature;
    if (changedSize) {
      buildBoard(next.rows, next.cols);
      updateCamera();
    }
    if (nextSignature !== signature || changedSize) {
      if (!changedSize && rebuildPieces) spawnTransitions(previous, next);
      signature = nextSignature;
      pieceSignature = nextPieceSignature;
      model = next;
      buildStatic(next, rebuildPieces);
      return;
    }
    model = next;
  }

  function destroy(): void {
    disposed = true;
    cancelAnimationFrame(frame);
    observer.disconnect();
    fx.destroy();
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerCancel);
    canvas.removeEventListener("wheel", onWheel);
    renderer.dispose();
    canvas.remove();
    for (const asset of linkAssets.values()) asset.material.dispose();
    linkAssets.clear();
  }

  function screenOf(key: Key): { x: number; y: number } | null {
    const point = worldOf(model.rows, model.cols, key);
    const ndc = new THREE.Vector3(point.x, 0.3, point.z).project(camera);
    // 视角放大或平移后，落在画面外的格子不应再把红点贴到画布边缘
    if (ndc.z > 1 || ndc.z < -1 || Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: rect.left + (ndc.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-ndc.y * 0.5 + 0.5) * rect.height,
    };
  }

  function info(): Record<string, any> {
    return {
      rows: model.rows,
      cols: model.cols,
      pieces: model.pieces.length,
      fogged: model.fogged.length,
      links: model.links.length,
      linkPhase,
      pieceBuilds,
      overlayBuilds,
      ...fx.info(),
      overlays: overlayGroup.children.length,
      arrows: arrowGroup.children.length,
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      zoom: t,
      panX,
      panZ,
      fit,
      topInset,
      aspect,
      canvas: [canvas.clientWidth, canvas.clientHeight],
      camera: camera.position.toArray(),
      targetT,
      tutorialCell: model.tutorialCell,
      tutorialArrow: model.tutorialArrow,
    };
  }

  resize();
  observer.observe(host);
  buildBoard(initial.rows, initial.cols);
  updateCamera();
  render(initial);
  frame = requestAnimationFrame(tick);

  return { canvas, render, resize, setTopInset, destroy, info, screenOf };
}
