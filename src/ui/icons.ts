import type { BuildChoice, Direction8, Piece, PieceType } from "../game/types";

const SVG_NS = "http://www.w3.org/2000/svg";

/** 八方向对应的旋转角度（度）：毒气的 V 形开口跟着方向转 */
const DIRECTION_ANGLE: Record<Direction8, number> = {
  up: 0,
  upRight: 45,
  right: 90,
  downRight: 135,
  down: 180,
  downLeft: 225,
  left: 270,
  upLeft: 315,
};

/** 造一个 SVG 根元素 */
function makeSvg(className: string): SVGSVGElement {
  const node = document.createElementNS(SVG_NS, "svg");
  node.setAttribute("viewBox", "0 0 100 100");
  node.setAttribute("class", className);
  node.setAttribute("aria-hidden", "true");
  return node;
}

/** 造一个 SVG 子元素 */
function shape<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

/** 步兵：空心圆 */
function drawInfantry(svg: SVGSVGElement): void {
  svg.append(shape("circle", { cx: 50, cy: 50, r: 30, class: "icon-stroke" }));
}

/** 工兵：圆圈 + 一把斜放的铲子（T 形握把 + 直柄 + 圆肩尖头铲刃） */
function drawSapper(svg: SVGSVGElement): void {
  svg.append(shape("circle", { cx: 50, cy: 50, r: 30, class: "icon-stroke" }));
  // 整把铲子绕中心斜放 45°，让图标看起来像工具而不是一个字符
  const shovel = shape("g", { transform: "rotate(45 50 50)" });
  // T 形握把
  shovel.append(shape("line", { x1: 43, y1: 21, x2: 57, y2: 21, class: "icon-stroke thin" }));
  // 直柄
  shovel.append(shape("line", { x1: 50, y1: 21, x2: 50, y2: 48, class: "icon-stroke thin" }));
  // 铲刃：顶边平、两肩圆、底部收成尖头
  shovel.append(
    shape("path", {
      d: "M 38 46 H 62 L 57 60 Q 50 71 50 75 Q 50 71 43 60 Z",
      class: "icon-fill",
      "stroke-linejoin": "round",
    }),
  );
  svg.append(shovel);
}

/** 屏障：X */
function drawBarrier(svg: SVGSVGElement): void {
  svg.append(shape("line", { x1: 24, y1: 24, x2: 76, y2: 76, class: "icon-stroke" }));
  svg.append(shape("line", { x1: 76, y1: 24, x2: 24, y2: 76, class: "icon-stroke" }));
}

/** 要塞：实心大正方形，编号写在正中间 */
function drawFortress(svg: SVGSVGElement, serial?: number): void {
  svg.append(
    shape("rect", { x: 10, y: 10, width: 80, height: 80, rx: 4, class: "icon-fill" }),
  );
  if (serial !== undefined) {
    const text = shape("text", {
      x: 50,
      y: 52,
      class: "icon-serial",
      "text-anchor": "middle",
      "dominant-baseline": "middle",
    });
    text.textContent = String(serial);
    svg.append(text);
  }
}

/** 炮兵：两条平行线（横竖同一形状，只是旋转） */
function drawArtillery(svg: SVGSVGElement, vertical: boolean): void {
  if (vertical) {
    svg.append(shape("line", { x1: 34, y1: 16, x2: 34, y2: 84, class: "icon-stroke" }));
    svg.append(shape("line", { x1: 66, y1: 16, x2: 66, y2: 84, class: "icon-stroke" }));
  } else {
    svg.append(shape("line", { x1: 16, y1: 34, x2: 84, y2: 34, class: "icon-stroke" }));
    svg.append(shape("line", { x1: 16, y1: 66, x2: 84, y2: 66, class: "icon-stroke" }));
  }
}

/** 毒气：V 形开口朝向 facing */
function drawPoison(svg: SVGSVGElement, facing: Direction8): void {
  const group = shape("g", {
    transform: "rotate(" + DIRECTION_ANGLE[facing] + " 50 50)",
  });
  // 默认（up）是「∧」箭头，尖角朝上，表示毒气往上方蔓延
  group.append(shape("path", { d: "M 22 68 L 50 30 L 78 68", class: "icon-stroke" }));
  svg.append(group);
}

/** 铁路：一条横线 + 中间结点 */
function drawRailway(svg: SVGSVGElement): void {
  svg.append(shape("line", { x1: 14, y1: 50, x2: 86, y2: 50, class: "icon-stroke" }));
  svg.append(shape("circle", { cx: 50, cy: 50, r: 8, class: "icon-fill" }));
}

/** 按棋子画出对应图标 */
export function createPieceIcon(piece: Piece): SVGSVGElement {
  const svg = makeSvg("piece-icon");
  drawByType(svg, piece.type, piece);
  return svg;
}

/** 按类型画图标（棋盘与候选栏共用） */
function drawByType(svg: SVGSVGElement, type: PieceType, piece?: Piece): void {
  switch (type) {
    case "infantry":
      drawInfantry(svg);
      break;
    case "sapper":
      drawSapper(svg);
      break;
    case "barrier":
      drawBarrier(svg);
      break;
    case "fortress":
      drawFortress(svg, piece?.serial);
      break;
    case "artillery":
      drawArtillery(svg, piece?.orientation === "vertical");
      break;
    case "poison":
      drawPoison(svg, piece?.facing ?? "up");
      break;
  }
}

/** 候选栏图标 */
export function createPaletteIcon(choice: BuildChoice): SVGSVGElement {
  const svg = makeSvg("palette-icon");
  if (choice === "railway") {
    drawRailway(svg);
  } else {
    drawByType(svg, choice);
  }
  return svg;
}
