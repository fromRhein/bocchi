/** 3D 棋子：语义严格对齐 2D 图标（环 / 铲 / X / 双轨 / V / 方板 / 铁路） */
import { extrudeLying, polygonShape, ringShape, roundRectShape } from "./kit3d";
import { serialTexture } from "./tex3d";

type ThreeModule = Record<string, any>;
export type PieceOwner = "red" | "blue";
export type PieceKind = "infantry" | "sapper" | "barrier" | "fortress" | "artillery" | "poison";

export interface PieceSpec {
  type: PieceKind;
  owner: PieceOwner | null;
  orientation?: "horizontal" | "vertical";
  facing?: string;
  hp: number;
  serial?: string;
  cutoff?: boolean;
}

export interface RailwaySpec {
  n: boolean;
  e: boolean;
  s: boolean;
  w: boolean;
}

export interface PieceFactory {
  build(spec: PieceSpec): any;
  railway(spec: RailwaySpec): any;
}

const OWNER_MAT: Record<PieceOwner, string> = { red: "red", blue: "blue" };

const FACING_ANGLE: Record<string, number> = {
  up: 0,
  upRight: Math.PI / 4,
  right: Math.PI / 2,
  downRight: (Math.PI * 3) / 4,
  down: Math.PI,
  downLeft: (-Math.PI * 3) / 4,
  left: -Math.PI / 2,
  upLeft: -Math.PI / 4,
};

export function createPieceFactory(THREE: ThreeModule, mats: Record<string, any>): PieceFactory {
  const geometryCache = new Map<string, any>();
  const ownerMat = (owner: PieceOwner | null): any => (owner === null ? mats.iron : mats[OWNER_MAT[owner]]);

  function cached(key: string, make: () => any): any {
    const found = geometryCache.get(key);
    if (found !== undefined) return found;
    const made = make();
    geometryCache.set(key, made);
    return made;
  }

  function mesh(geometry: any, material: any, x = 0, y = 0, z = 0): any {
    const item = new THREE.Mesh(geometry, material);
    item.position.set(x, y, z);
    item.castShadow = true;
    item.receiveShadow = true;
    return item;
  }

  function additive(parent: any, child: any): any {
    parent.add(child);
    return child;
  }

  function ring(outer: number, inner: number, height: number, material: any): any {
    const geometry = cached(`ring:${outer}:${inner}:${height}`, () =>
      extrudeLying(THREE, ringShape(THREE, outer, inner), height, Math.min(0.035, height * 0.16)),
    );
    const item = mesh(geometry, material);
    item.receiveShadow = true;
    return item;
  }

  function infantry(spec: PieceSpec): any {
    const group = new THREE.Group();
    additive(group, ring(0.98, 0.74, 0.5, ownerMat(spec.owner)));
    const ribGeometry = cached("infantry-rib", () => new THREE.BoxGeometry(0.24, 0.05, 0.1));
    for (let i = 0; i < 8; i += 1) {
      const angle = (i / 8) * Math.PI * 2;
      const rib = mesh(ribGeometry, mats.iron, Math.sin(angle) * 0.72, 0.47, Math.cos(angle) * 0.72);
      rib.rotation.y = angle;
      additive(group, rib);
    }
    const hub = mesh(cached("infantry-hub", () => new THREE.CylinderGeometry(0.3, 0.34, 0.16, 28)), mats.iron, 0, 0.08, 0);
    additive(group, hub);
    const cap = mesh(cached("infantry-cap", () => new THREE.CylinderGeometry(0.2, 0.24, 0.1, 24)), mats.steel, 0, 0.56, 0);
    additive(group, cap);
    return group;
  }

  function sapper(spec: PieceSpec): any {
    const group = new THREE.Group();
    additive(group, ring(0.96, 0.76, 0.42, ownerMat(spec.owner)));
    const blade = cached("sapper-blade", () =>
      extrudeLying(
        THREE,
        polygonShape(THREE, [
          [-0.3, 0.34],
          [0.3, 0.34],
          [0.22, -0.02],
          [0, -0.52],
          [-0.22, -0.02],
        ]),
        0.12,
        0.02,
      ),
    );
    const bladeMesh = mesh(blade, mats.steel, 0, 0.44, 0.08);
    bladeMesh.rotation.y = Math.PI / 4;
    additive(group, bladeMesh);
    const shaft = mesh(cached("sapper-shaft", () => new THREE.CylinderGeometry(0.05, 0.055, 0.72, 10)), mats.wood, 0, 0.55, -0.18);
    shaft.rotation.x = Math.PI / 2;
    shaft.rotation.y = Math.PI / 4;
    additive(group, shaft);
    const grip = mesh(cached("sapper-grip", () => new THREE.BoxGeometry(0.38, 0.07, 0.09)), mats.wood, -0.22, 0.55, -0.4);
    grip.rotation.y = Math.PI / 4;
    additive(group, grip);
    const collar = mesh(cached("sapper-collar", () => new THREE.CylinderGeometry(0.09, 0.09, 0.07, 14)), mats.brass, 0, 0.47, 0.05);
    additive(group, collar);
    return group;
  }

  function barrier(spec: PieceSpec): any {
    const group = new THREE.Group();
    const beamGeometry = cached("barrier-beam", () => new THREE.BoxGeometry(2.5, 0.24, 0.26));
    for (const sign of [1, -1]) {
      const beam = mesh(beamGeometry, mats.steel, 0, 0.36, 0);
      beam.rotation.y = sign * (Math.PI / 4);
      additive(group, beam);
    }
    const footGeometry = cached("barrier-foot", () => new THREE.BoxGeometry(0.24, 0.14, 0.24));
    for (const x of [-0.88, 0.88]) {
      for (const z of [-0.88, 0.88]) {
        additive(group, mesh(footGeometry, mats.iron, x, 0.07, z));
      }
    }
    const capGeometry = cached("barrier-cap", () => new THREE.BoxGeometry(0.2, 0.18, 0.2));
    for (const x of [-0.98, 0.98]) {
      additive(group, mesh(capGeometry, ownerMat(spec.owner), x, 0.44, 0));
    }
    return group;
  }

  function artillery(spec: PieceSpec): any {
    const group = new THREE.Group();
    const railGeometry = cached("artillery-rail", () => new THREE.BoxGeometry(1.86, 0.14, 0.2));
    for (const z of [-0.5, 0.5]) {
      additive(group, mesh(railGeometry, mats.steel, 0, 0.09, z));
    }
    const wheelGeometry = cached("artillery-wheel", () => new THREE.CylinderGeometry(0.27, 0.27, 0.12, 24));
    for (const x of [-0.36, 0.36]) {
      for (const z of [-0.5, 0.5]) {
        const wheel = mesh(wheelGeometry, mats.dark, x, 0.27, z);
        wheel.rotation.z = Math.PI / 2;
        additive(group, wheel);
      }
    }
    const carriage = mesh(cached("artillery-carriage", () => new THREE.BoxGeometry(0.62, 0.28, 0.72)), mats.iron, 0, 0.34, 0);
    additive(group, carriage);
    const barrel = mesh(cached("artillery-barrel", () => new THREE.CylinderGeometry(0.13, 0.15, 1.2, 20)), mats.brass, 0, 0.58, 0);
    barrel.rotation.z = Math.PI / 2;
    additive(group, barrel);
    const muzzleGeometry = cached("artillery-muzzle", () => new THREE.CylinderGeometry(0.185, 0.185, 0.1, 20));
    for (const x of [-0.62, 0.62]) {
      const muzzle = mesh(muzzleGeometry, mats.brass, x, 0.58, 0);
      muzzle.rotation.z = Math.PI / 2;
      additive(group, muzzle);
    }
    const shield = mesh(cached("artillery-shield", () => new THREE.BoxGeometry(0.1, 0.36, 0.8)), ownerMat(spec.owner), -0.1, 0.6, 0);
    additive(group, shield);
    if (spec.orientation === "vertical") group.rotation.y = Math.PI / 2;
    return group;
  }

  function poison(spec: PieceSpec): any {
    const group = new THREE.Group();
    const armLength = Math.hypot(0.8, 1.2);
    const armGeometry = cached("poison-arm", () => new THREE.BoxGeometry(armLength, 0.56, 0.26));
    const arms: Array<[number, number, number]> = [
      [-0.4, Math.atan2(-1.2, 0.8), 0],
      [0.4, -Math.atan2(-1.2, -0.8), 0],
    ];
    for (const arm of arms) {
      const beam = mesh(armGeometry, mats.olive, arm[0], 0.29, 0.02);
      beam.rotation.y = -arm[1];
      additive(group, beam);
    }
    const stripeGeometry = cached("poison-stripe", () => new THREE.BoxGeometry(armLength * 0.94, 0.08, 0.3));
    for (const arm of arms) {
      const stripe = mesh(stripeGeometry, ownerMat(spec.owner), arm[0], 0.54, 0.02);
      stripe.rotation.y = -arm[1];
      additive(group, stripe);
    }
    const canGeometry = cached("poison-can", () => new THREE.CylinderGeometry(0.14, 0.14, 0.46, 16));
    for (const x of [-0.52, 0, 0.52]) {
      additive(group, mesh(canGeometry, mats.iron, x, 0.23, 0.36 + Math.abs(x) * 0.18));
    }
    const valveGeometry = cached("poison-valve", () => new THREE.CylinderGeometry(0.07, 0.07, 0.12, 10));
    for (const x of [-0.52, 0, 0.52]) {
      additive(group, mesh(valveGeometry, mats.brass, x, 0.5, 0.36 + Math.abs(x) * 0.18));
    }
    if (spec.facing !== undefined) group.rotation.y = FACING_ANGLE[spec.facing] ?? 0;
    return group;
  }

  function fortress(spec: PieceSpec): any {
    const group = new THREE.Group();
    const base = mesh(
      cached("fortress-base", () => extrudeLying(THREE, roundRectShape(THREE, 2.26, 2.26, 0.2), 0.26, 0.03)),
      mats.iron,
      0,
      0,
      0,
    );
    additive(group, base);
    const wallGeometry = cached("fortress-wall", () => new THREE.BoxGeometry(1.92, 0.5, 0.16));
    const walls: Array<[number, number, number]> = [
      [0, 0, -1.05],
      [0, 0, 1.05],
      [-1.05, Math.PI / 2, 0],
      [1.05, Math.PI / 2, 0],
    ];
    walls.forEach((wall, index) => {
      const damaged = spec.hp < 2 && index === 0;
      if (damaged) return;
      const item = mesh(wallGeometry, ownerMat(spec.owner), wall[0], 0.5, wall[2]);
      item.rotation.y = wall[1];
      additive(group, item);
    });
    const towerGeometry = cached("fortress-tower", () => new THREE.CylinderGeometry(0.22, 0.24, 0.56, 18));
    const capGeometry = cached("fortress-cap", () => new THREE.CylinderGeometry(0.27, 0.27, 0.12, 18));
    [[-0.95, -0.95], [0.95, -0.95], [-0.95, 0.95], [0.95, 0.95]].forEach((corner, index) => {
      if (spec.hp < 2 && index === 1) return;
      additive(group, mesh(towerGeometry, mats.iron, corner[0], 0.56, corner[1]));
      additive(group, mesh(capGeometry, ownerMat(spec.owner), corner[0], 0.9, corner[1]));
    });
    const merlonGeometry = cached("fortress-merlon", () => new THREE.BoxGeometry(0.2, 0.16, 0.2));
    for (const x of [-0.55, 0, 0.55]) {
      additive(group, mesh(merlonGeometry, mats.iron, x, 0.82, -1.02));
      additive(group, mesh(merlonGeometry, mats.iron, x, 0.82, 1.02));
    }
    for (const z of [-0.55, 0, 0.55]) {
      additive(group, mesh(merlonGeometry, mats.iron, -1.02, 0.82, z));
      additive(group, mesh(merlonGeometry, mats.iron, 1.02, 0.82, z));
    }
    if (spec.hp < 2) {
      const scorch = mesh(
        cached("fortress-scorch", () => {
          const geometry = new THREE.CircleGeometry(0.5, 24);
          geometry.rotateX(-Math.PI / 2);
          return geometry;
        }),
        new THREE.MeshBasicMaterial({ color: 0x151312, transparent: true, opacity: 0.55, depthWrite: false }),
        0.2,
        0.27,
        -0.25,
      );
      additive(group, scorch);
      const crack = mesh(cached("fortress-crack", () => new THREE.BoxGeometry(0.08, 0.02, 0.9)), mats.dark, 0.1, 0.275, 0.05);
      crack.rotation.y = 0.4;
      additive(group, crack);
    }
    if (spec.serial !== undefined && spec.serial !== "") {
      const plate = new THREE.Mesh(
        cached("fortress-plate", () => new THREE.PlaneGeometry(0.64, 0.64)),
        new THREE.MeshBasicMaterial({
          map: serialTexture(THREE, spec.serial),
          transparent: true,
          depthWrite: false,
        }),
      );
      plate.rotation.x = -Math.PI / 2;
      plate.position.set(0, 0.272, 0.22);
      additive(group, plate);
    }
    return group;
  }

  function railway(spec: RailwaySpec): any {
    const group = new THREE.Group();
    const count = [spec.n, spec.e, spec.s, spec.w].filter(Boolean).length;
    const sleeperGeometry = cached("rail-sleeper", () => new THREE.BoxGeometry(2.98, 0.08, 0.6));
    const railGeometry = cached("rail-rail", () => new THREE.BoxGeometry(2.98, 0.07, 0.07));
    const tieGeometry = cached("rail-tie", () => new THREE.BoxGeometry(0.18, 0.05, 0.56));
    const axes: Array<[number, boolean]> = [];
    if (spec.e || spec.w) axes.push([0, true]);
    if (spec.n || spec.s) axes.push([Math.PI / 2, true]);
    if (axes.length === 0) axes.push([0, false]);
    const usedAxes = count === 0 ? [] : axes;
    if (usedAxes.length === 0) {
      additive(group, mesh(sleeperGeometry, mats.wood, 0, 0.04, 0));
      additive(group, mesh(cached("rail-disc", () => new THREE.CylinderGeometry(0.24, 0.24, 0.08, 24)), mats.brass, 0, 0.16, 0));
      return group;
    }
    for (const axis of usedAxes) {
      const holder = new THREE.Group();
      holder.rotation.y = axis[0];
      additive(holder, mesh(sleeperGeometry, mats.wood, 0, 0.04, 0));
      for (let i = -3; i <= 3; i += 1) {
        additive(holder, mesh(tieGeometry, mats.wood, i * 0.4, 0.1, 0));
      }
      for (const z of [-0.18, 0.18]) {
        additive(holder, mesh(railGeometry, mats.steel, 0, 0.15, z));
      }
      group.add(holder);
    }
    if (usedAxes.length > 1) {
      additive(group, mesh(cached("rail-disc", () => new THREE.CylinderGeometry(0.24, 0.24, 0.08, 24)), mats.brass, 0, 0.2, 0));
    }
    return group;
  }

  function build(spec: PieceSpec): any {
    let group: any;
    switch (spec.type) {
      case "infantry":
        group = infantry(spec);
        break;
      case "sapper":
        group = sapper(spec);
        break;
      case "barrier":
        group = barrier(spec);
        break;
      case "artillery":
        group = artillery(spec);
        break;
      case "poison":
        group = poison(spec);
        break;
      case "fortress":
        group = fortress(spec);
        break;
      default:
        group = infantry(spec);
    }
    group.userData.piece = spec.type;
    return group;
  }

  return { build, railway };
}
