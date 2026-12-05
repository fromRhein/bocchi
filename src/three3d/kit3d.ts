/** 3D 几何套件：把 2D 图标形状挤出成立体棋子 */
type ThreeModule = Record<string, any>;

/** 圆环（步兵 / 工兵的底环） */
export function ringShape(THREE: ThreeModule, outer: number, inner: number): any {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  return shape;
}

/** 圆角矩形（要塞底板） */
export function roundRectShape(THREE: ThreeModule, width: number, height: number, radius: number): any {
  const shape = new THREE.Shape();
  const x = -width / 2;
  const y = -height / 2;
  shape.moveTo(x + radius, y);
  shape.lineTo(x + width - radius, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + radius);
  shape.lineTo(x + width, y + height - radius);
  shape.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  shape.lineTo(x + radius, y + height);
  shape.quadraticCurveTo(x, y + height, x, y + height - radius);
  shape.lineTo(x, y + radius);
  shape.quadraticCurveTo(x, y, x + radius, y);
  return shape;
}

/** 多边形 */
export function polygonShape(THREE: ThreeModule, points: Array<[number, number]>): any {
  const shape = new THREE.Shape();
  points.forEach((point, index) => {
    if (index === 0) shape.moveTo(point[0], point[1]);
    else shape.lineTo(point[0], point[1]);
  });
  shape.closePath();
  return shape;
}

/** 把平面形状立起来：形状的 +Y 对应世界 -Z，厚度沿 +Y */
export function extrudeLying(THREE: ThreeModule, shape: any, height: number, bevel = 0.035): any {
  const scale = Math.min(bevel, Math.max(0.008, height * 0.14));
  const depth = Math.max(0.012, height - scale * 2);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: scale,
    bevelSize: scale * 0.85,
    bevelSegments: 2,
    curveSegments: 48,
    steps: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, scale, 0);
  geometry.computeVertexNormals();
  return geometry;
}

/** 长方体快捷方式 */
export function box(THREE: ThreeModule, width: number, height: number, depth: number, material: any): any {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** 圆柱快捷方式 */
export function cylinder(THREE: ThreeModule, radiusTop: number, radiusBottom: number, height: number, material: any, segments = 20): any {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** 8 向 / 4 向箭头：形状指向 -Z，带尾杆 */
export function arrowShape(THREE: ThreeModule, length = 1.05, width = 0.62): any {
  const half = width / 2;
  const headLength = length * 0.55;
  const tail = width * 0.24;
  return polygonShape(THREE, [
    [0, length / 2],
    [half, length / 2 - headLength],
    [tail, length / 2 - headLength],
    [tail, -length / 2],
    [-tail, -length / 2],
    [-tail, length / 2 - headLength],
    [-half, length / 2 - headLength],
  ]);
}

/** 从航向 delta 算绕 Y 的旋转角（形状默认指向 -Z） */
export function yawForDelta(dr: number, dc: number): number {
  return Math.atan2(-dc, -dr);
}
