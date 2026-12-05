/** 3D 棋盘场景：正上方全瞰起手，可缩放（放大降俯角），缩小后可平移 */
import type { BoardModel, Key } from "./board3d";
import { CELL, cellAt, keyOf, parseKey, worldOf } from "./board3d";
import type { PieceFactory } from "./pieces3d";
import { createPieceFactory } from "./pieces3d";
import { arrowShape, box, extrudeLying, yawForDelta } from "./kit3d";
import { boardTexture, createMaterials, dashTexture } from "./tex3d";
import { loadThree } from "./three-loader";

type ThreeModule = Record<string, any>;

export interface SceneCallbacks {
  onCell?: (key: Key) => void;
  onArrow?: (value: string) => void;
  onCancel?: () => void;
}

export interface SceneHandle {
  canvas: HTMLCanvasElement;
  render: (model: BoardModel) => void;
  resize: () => void;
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

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

export async function mountScene3D(
  host: HTMLElement,
  initial: BoardModel,
  callbacks: SceneCallbacks,
): Promise<SceneHandle> {
  const THREE = (await loadThree()) as ThreeModule;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.03;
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
  if (getComputedStyle(host).position === "static") host.style.position = "relative";
  host.append(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x161917);
  scene.fog = new THREE.FogExp2(0x161917, 0.0085);

  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 400);
  camera.up.set(0, 0, -1);

  const lights = new THREE.Group();
  scene.add(lights);
  const hemi = new THREE.HemisphereLight(0xf4efe2, 0x2b2a24, 0.62);
  lights.add(hemi);
  const key = new THREE.DirectionalLight(0xfff2dd, 2.05);
  key.position.set(24, 46, 18);
  key.castShadow = true;
  key.shadow.mapSize.width = 2048;
  key.shadow.mapSize.height = 2048;
  key.shadow.bias = -0.0008;
  lights.add(key);
  const rim = new THREE.DirectionalLight(0xbcd0e0, 0.72);
  rim.position.set(-30, 24, -26);
  lights.add(rim);
  const fill = new THREE.DirectionalLight(0xe8d9c0, 0.32);
  fill.position.set(6, 12, 34);
  lights.add(fill);

  const boardGroup = new THREE.Group();
  const pieceGroup = new THREE.Group();
  const overlayGroup = new THREE.Group();
  const arrowGroup = new THREE.Group();
  scene.add(boardGroup, pieceGroup, overlayGroup, arrowGroup);

  const materials = createMaterials(THREE);
  const factory: PieceFactory = createPieceFactory(THREE, materials);
  const groundMaterial = new THREE.MeshStandardMaterial({ color: 0x101312, roughness: 0.98, metalness: 0 });
  const rimMaterial = new THREE.MeshStandardMaterial({ color: 0x2b2119, roughness: 0.82, metalness: 0.06 });
  const flatCache = new Map<string, any>();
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

  function dot(key: Key, radius: number, color: number, opacity: number, y: number): any {
    const geometry = new THREE.CircleGeometry(radius, 32);
    geometry.rotateX(-Math.PI / 2);
    const pos = worldOf(model.rows, model.cols, key);
    const item = new THREE.Mesh(geometry, flat(color, opacity));
    item.position.set(pos.x, y, pos.z);
    item.renderOrder = 3;
    return item;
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
  let fit = 100;
  let panX = 0;
  let panZ = 0;
  let t = MIN_T;
  let targetT = MIN_T;
  let disposed = false;
  let signature = "";
  let frame = 0;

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
      new THREE.MeshStandardMaterial({ map: boardMap, roughness: 0.94, metalness: 0.02 }),
    );
    boardMesh.rotation.x = -Math.PI / 2;
    boardMesh.position.y = 0;
    boardMesh.receiveShadow = true;
    boardGroup.add(boardMesh);

    const rim = new THREE.Mesh(new THREE.BoxGeometry(width + 0.9, 0.44, depth + 0.9), rimMaterial);
    rim.position.y = -0.23;
    rim.receiveShadow = true;
    rim.castShadow = true;
    boardGroup.add(rim);

    const table = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), groundMaterial);
    table.rotation.x = -Math.PI / 2;
    table.position.y = -0.46;
    table.receiveShadow = true;
    boardGroup.add(table);

    key.shadow.camera.left = -Math.max(width, depth) * 0.9 - 8;
    key.shadow.camera.right = Math.max(width, depth) * 0.9 + 8;
    key.shadow.camera.top = Math.max(width, depth) * 0.9 + 8;
    key.shadow.camera.bottom = -Math.max(width, depth) * 0.9 - 8;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 160;
    key.shadow.camera.updateProjectionMatrix();

    fit = Math.max(
      (depth / 2 + 1.7) / Math.tan((FOV * Math.PI) / 360),
      (width / 2 + 1.7) / (Math.tan((FOV * Math.PI) / 360) * aspect),
    );
    builtRows = rows;
    builtCols = cols;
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

  function buildStatic(next: BoardModel): void {
    clear(pieceGroup);
    clear(overlayGroup);
    clear(arrowGroup);
    pickables.length = 0;
    readyDots.length = 0;
    billboards.length = 0;
    jobBars.clear();
    cooldownBars.clear();

    const fogged = new Set(next.fogged);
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

    for (const key of next.gasFilled) {
      if (fogged.has(key)) continue;
      const item = groundPlane(2.94, 2.94, 0x1f7a3c, 0.46, 0.055);
      const pos = worldOf(next.rows, next.cols, key);
      item.position.set(pos.x, 0.055, pos.z);
      overlayGroup.add(item);
    }

    const zones: Array<[Key[], number, number]> = [
      [next.protectionRed, 0x9a3b30, 0.08],
      [next.protectionBlue, 0x2f5c99, 0.08],
      [next.fireRed, 0xc54a33, 0.17],
      [next.fireBlue, 0x3c6fbe, 0.17],
      [next.gasZone, 0x2f9448, 0.2],
    ];
    for (const zone of zones) {
      for (const key of zone[0]) {
        if (fogged.has(key)) continue;
        const pos = worldOf(next.rows, next.cols, key);
        const item = groundPlane(2.94, 2.94, zone[1], zone[2], 0.04);
        item.position.set(pos.x, 0.04, pos.z);
        overlayGroup.add(item);
      }
    }

    for (const key of next.hints) overlayGroup.add(dot(key, 0.28, 0xffd34a, 0.9, 0.075));
    for (const key of next.targets) overlayGroup.add(dot(key, 0.4, 0xe4553c, 0.92, 0.078));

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
      const geometry = new THREE.PlaneGeometry(length, 0.3);
      geometry.rotateX(-Math.PI / 2);
      const item = new THREE.Mesh(geometry, asset.material);
      const materialCopy = asset.material.clone();
      materialCopy.map = asset.texture.clone();
      materialCopy.map.needsUpdate = true;
      materialCopy.map.repeat.set(repeat, 1);
      item.material = materialCopy;
      item.position.set((from.x + to.x) / 2, 0.34, (from.z + to.z) / 2);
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

    for (const key of fogged) {
      const pos = worldOf(next.rows, next.cols, key);
      const item = groundPlane(2.96, 2.96, 0x05070a, 0.965, 0.1);
      item.position.set(pos.x, 0.1, pos.z);
      item.renderOrder = 8;
      overlayGroup.add(item);
    }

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
      const material = new THREE.MeshStandardMaterial({
        color: 0xe6c25a,
        roughness: 0.42,
        metalness: 0.28,
        emissive: 0x3f2f08,
        emissiveIntensity: 0.6,
      });
      const group = new THREE.Group();
      group.position.set(x, 0.62, z);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      group.add(mesh);
      group.rotation.y = yawForDelta(arrow.dr, arrow.dc);
      const pick: PickInfo = { kind: "arrow", value: arrow.value };
      group.userData.pick = pick;
      mesh.userData.pick = pick;
      pickables.push(mesh);
      arrowGroup.add(group);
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
    ]);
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
    const limitX = Math.max(0, (model.cols * CELL) / 2 + CELL * 0.2 - halfW * 0.72);
    const limitZ = Math.max(0, (model.rows * CELL) / 2 + CELL * 0.2 - halfH * 0.72);
    if (t <= 0.02) {
      panX = 0;
      panZ = 0;
    } else {
      panX = clamp(panX, -limitX, limitX);
      panZ = clamp(panZ, -limitZ, limitZ);
    }
    camera.position.set(panX, Math.sin(elev) * dist, panZ + Math.cos(elev) * dist);
    camera.up.set(0, 0, -1);
    camera.lookAt(panX, 0, panZ);
  }

  function resize(): void {
    const width = host.clientWidth || window.innerWidth;
    const height = host.clientHeight || window.innerHeight;
    renderer.setSize(width, height, false);
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    aspect = height > 0 ? width / height : 1;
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
    const delta = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;
    elapsed += delta;
    t += (targetT - t) * Math.min(1, delta * 9);
    updateCamera();

    for (const item of billboards) {
      const flow = item.userData.flow;
      if (flow !== undefined) {
        flow.texture.offset.x -= delta * 0.9;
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
    model = next;
    const nextSignature = signatureOf(next);
    const changedSize = next.rows !== builtRows || next.cols !== builtCols;
    if (changedSize) {
      buildBoard(next.rows, next.cols);
      updateCamera();
    }
    if (nextSignature !== signature || changedSize) {
      signature = nextSignature;
      buildStatic(next);
    }
  }

  function destroy(): void {
    disposed = true;
    cancelAnimationFrame(frame);
    observer.disconnect();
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
    if (ndc.z > 1 || ndc.z < -1) return null;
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
      overlays: overlayGroup.children.length,
      arrows: arrowGroup.children.length,
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      zoom: t,
      panX,
      panZ,
      fit,
      aspect,
      canvas: [canvas.clientWidth, canvas.clientHeight],
      camera: camera.position.toArray(),
      targetT,
    };
  }

  resize();
  observer.observe(host);
  buildBoard(initial.rows, initial.cols);
  updateCamera();
  render(initial);
  frame = requestAnimationFrame(tick);

  return { canvas, render, resize, destroy, info, screenOf };
}
