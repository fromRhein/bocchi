/** R43 教学战役：一局标准 10×16 对局，红方玩家、蓝方固定脚本，不预置任何棋子 */
import { chooseAction, chooseOrientation, endTurn, handleCellClick, selectPiece } from "../game/game";
import type { GameState } from "../game/game";
import type { BuildChoice, Direction8, Orientation } from "../game/types";

export type TutorialTarget =
  | { kind: "cell"; row: number; col: number }
  | { kind: "palette"; choice: BuildChoice }
  | { kind: "action"; action: string }
  | { kind: "orientation"; value: Orientation | Direction8 }
  | null;

export interface CampaignStep {
  title: string;
  text: string;
  target: TutorialTarget;
  /** 完成这一步后结束红方回合，让蓝方脚本行动，再回到红方 */
  endTurnAfter?: boolean;
}

const cell = (row: number, col: number): TutorialTarget => ({ kind: "cell", row, col });
const palette = (choice: BuildChoice): TutorialTarget => ({ kind: "palette", choice });
const action = (name: string): TutorialTarget => ({ kind: "action", action: name });
const orient = (value: Orientation | Direction8): TutorialTarget => ({ kind: "orientation", value });
const say = (title: string, text: string, target: TutorialTarget, endTurnAfter = false): CampaignStep => ({ title, text, target, endTurnAfter });

/** 蓝方脚本：每一步都走真实对局函数，和玩家操作完全同一条路径 */
function blueRail(state: GameState, cells: Array<{ row: number; col: number }>): void {
  selectPiece(state, "railway");
  for (const coord of cells) handleCellClick(state, coord);
  selectPiece(state, null);
}

function blueBuild(state: GameState, type: BuildChoice, row: number, col: number, value?: Orientation): void {
  selectPiece(state, type);
  handleCellClick(state, { row, col });
  if (value !== undefined) chooseOrientation(state, value);
  selectPiece(state, null);
}

/** 蓝方炮兵开一炮：同样走选中、开火、点目标三段真实操作 */
function blueFire(state: GameState, from: { row: number; col: number }, to: { row: number; col: number }): void {
  handleCellClick(state, from);
  chooseAction(state, "fire");
  handleCellClick(state, to);
  selectPiece(state, null);
}

/** 蓝方只铺铁路、建步兵与一门炮兵；之后停手，让玩家完成进攻 */
export function runBlueTurn(state: GameState, turn: number): void {
  if (state.winner !== null || state.currentPlayer !== "blue") return;
  switch (turn) {
    case 1:
      blueRail(state, [{ row: 8, col: 15 }, { row: 8, col: 14 }, { row: 8, col: 13 }]);
      break;
    case 2:
      blueRail(state, [{ row: 8, col: 12 }, { row: 8, col: 11 }, { row: 7, col: 15 }]);
      break;
    case 3:
      blueRail(state, [{ row: 6, col: 15 }, { row: 5, col: 15 }, { row: 4, col: 15 }]);
      break;
    case 4:
      blueRail(state, [{ row: 3, col: 15 }, { row: 2, col: 15 }, { row: 2, col: 14 }]);
      break;
    case 5:
      blueRail(state, [{ row: 2, col: 13 }, { row: 2, col: 12 }, { row: 2, col: 11 }]);
      break;
    case 6: {
      // 第一个铁路上的蓝方步兵：先建在支线 (7,15)，再把铁路铺到它脚下
      blueBuild(state, "infantry", 7, 15);
      selectPiece(state, "railway");
      handleCellClick(state, { row: 7, col: 15 });
      selectPiece(state, null);
      break;
    }
    case 7:
      blueBuild(state, "artillery", 2, 11, "horizontal");
      break;
    case 8:
      // 先打红方要塞一炮，把它削到 1 点生命；等会儿展开时正好验证生命不重置
      blueFire(state, { row: 2, col: 11 }, { row: 3, col: 9 });
      break;
    case 9:
      // 第二座要塞已建好，再打第一座一炮，验证后建要塞能挡住
      blueFire(state, { row: 2, col: 11 }, { row: 3, col: 9 });
      break;
    case 10:
      blueBuild(state, "infantry", 8, 11);
      break;
    default:
      break;
  }
}

/** 蓝方这一回合有没有可执行脚本（用于教学只快进蓝方） */
export function blueHasScript(turn: number): boolean {
  return turn >= 1 && turn <= 10;
}

/**
 * 完成一个玩家步骤：必要时换蓝方、跑蓝方脚本、再换回红方。
 * 返回下一回合的蓝方脚本序号。
 */
export function finishCampaignStep(state: GameState, step: CampaignStep, blueTurn: number): number {
  if (!step.endTurnAfter || state.winner !== null || state.currentPlayer !== "red") return blueTurn;
  endTurn(state);
  blueTurn += 1;
  runBlueTurn(state, blueTurn);
  // endTurn 后 TS 仍按旧字面量收窄，这里显式放宽再判断是否轮到蓝方收尾
  const afterBlue: string = state.currentPlayer;
  if (state.winner === null && afterBlue === "blue") endTurn(state);
  return blueTurn;
}

export const CAMPAIGN: CampaignStep[] = [
  say(
    "欢迎来到 BOCCHI",
    "欢迎来到 BOCCHI。接下来是一整局标准对局：你执红方，蓝方按固定脚本行动；棋子、铁路、要塞和毒气都由你亲手建造，最后以实战胜利收尾。棋盘上闪动的格子、候选或按钮，就是当前要操作的位置。",
    null,
  ),
  say("补给从哪里来", "红方大本营在左边，营内两名步兵是补给的起点，各自把补给送到周围 8 格。被补给的步兵、工兵、要塞和铁路会继续把补给传给自己的 8 邻，一格一格接到前线。只有落在补给里的单位才能建造和行动。先选「步兵」。", palette("infantry")),
  say("放下第一个步兵", "所有棋子都要建在己方补给内；步兵还要紧挨己方已补给的步兵，或站在己方连通铁路上。点这个高亮格：它在补给源旁边，放下后也会成为新的补给点。", cell(2, 2), true),
  say("开始铺铁路", "铁路不占本回合行动，每回合最多铺 3 格。它会把补给和建造范围延伸到远处，也能让炮兵沿线移动。先选「铁路」。", palette("railway")),
  say("铺第一格铁路", "铁路要从己方步兵或已有铁路接壤处延伸，并且目标格在补给范围内。点这个格子。", cell(2, 2)),
  say("继续延伸", "铁路可以连续铺。点旁边这格。", cell(2, 3)),
  say("第三格", "本回合铺满 3 格。铺过铁路后，本回合不能再选普通单位，只能继续铺铁路或结束回合；教学会在第 3 格自动换手。", cell(2, 4), true),
  say("再铺一段", "新回合重新获得 3 格铁路额度。继续从铁路末端往外铺。先选「铁路」。", palette("railway")),
  say("铁路第五格", "点这里。", cell(2, 5)),
  say("铁路第六格", "继续。", cell(2, 6)),
  say("铁路第七格", "第 3 格铺完就换手。", cell(2, 7), true),
  say("铁路上的远程建造", "现在铁路已经从大本营伸到前线。选「步兵」，准备利用铁路网络在远处建兵。", palette("infantry")),
  say("在铁路上建步兵", "目标格在己方铁路网络上、且被补给时，可以跳过接壤限制直接建步兵或炮兵。点这个铁路格。", cell(2, 7), true),
  say("把铁路推到蓝方炮口前", "再选「铁路」，把线路继续推向蓝方。", palette("railway")),
  say("铁路第八格", "点这里。", cell(2, 8)),
  say("铁路第九格", "再一格。", cell(2, 9), true),
  say("建前锋步兵", "选「步兵」，放在铁路末端。", palette("infantry")),
  say("铁路末端的步兵", "它会成为前方建造的接壤点。点这个铁路格。", cell(2, 9), true),
  say("先建一座要塞", "要塞被补给时，会把补给继续传给周围 8 格，并保护周围 8 格内的己方单位不被炮击。建造上，它开的是一条十字通道：要塞上下左右四格中，只要有一格站着己方已补给的步兵，另外三格就能建步兵；目标格本身仍要在补给内，斜角不行。同一方内，后建的要塞编号更大，能替编号更小的先建要塞挡炮，反过来不行；保护者自己也要接着补给。它现在正对蓝方炮口，等会儿会先挨一炮。选「要塞」。", palette("fortress")),
  say("放下要塞", "要塞要建在补给范围内，紧挨己方步兵。点这个格子。教学会替你结束本回合，蓝方随后在铁路尽头架炮。", cell(3, 9), true),
  say("蓝方架好了炮", "上一回合已经交给蓝方，它在铁路尽头架起一门炮。点「继续」结束本回合，蓝方就会朝要塞开火。", null, true),
  say("要塞挨了一炮", "炮击命中，要塞只剩 1 点生命，但它仍然保护周围 8 格的己方单位，展开也不会回血。点「继续」。", null),
  say("再建一座要塞", "要塞保护要塞要按编号判定：同一方内，后建的要塞编号更大，能替编号更小的先建要塞挡炮，反过来不行；保护者自己也要接着补给。选中「要塞」，在旧要塞旁边再建一座。", palette("fortress")),
  say("放在旧要塞旁边", "点这个格子，把第二座要塞建在第一座左边。它建得更晚，编号更大；教学随后替你结束回合，让蓝方再朝第一座要塞开一炮。", cell(3, 8), true),
  say("炮击被第二座要塞挡住", "蓝方又朝第一座要塞开了一炮，但第二座要塞编号更大，替它挡住了炮击：第一座仍剩 1 点生命，没有掉血。保护只挡敌方炮击，不挡工兵爆炸、毒气或步兵；己方炮兵也无视这层保护。展开或受损都不会改变编号，只有重建才会拿到新编号。接下来用屏障封住炮口。", null),
  say("用屏障顶住炮口", "屏障不属于任何一方，不传导补给，也挡不住步兵通过；但正对炮口一格时，会让那个方向的整个火力区消失；两枚屏障夹住一个斜角时，那个斜角格不能放子。选「屏障」。", palette("barrier")),
  say("放下屏障", "这一格正对蓝方炮口的左边第一格。放下后，蓝方那门炮朝左的整个火力区都被封死；红方自己的炮在屏障后方仍然可以越过它打远处。", cell(2, 10), true),
  say("建造炮兵", "选「炮兵」。炮兵每方最多 3 门，开炮不占行动，但每门每回合只能开一次；装填、转向或移动后的当回合不能再开炮。", palette("artillery")),
  say("把炮放在铁路上", "炮兵可以建在己方铁路格上，享受铁路补给。炮兵只接受补给，不向外传导。点这个铁路格。", cell(2, 8)),
  say("选择炮口", "炮口是一条直线：横向时，正前方一格为中心、左右各 3 深、上下各 1 宽的 3×3 区域是火力区；正前方紧邻一格若有屏障，整个方向失效。选「横向」。", orient("horizontal"), true),
  say("选中炮兵", "点一下这门炮，棋盘会显示红色斜线的火力区；接着直接点火力区里的目标开炮，炮击不消耗本回合行动。", cell(2, 8)),
  say("打掉蓝方炮兵", "蓝方炮就在火力区里。点它。打掉单位不会拆掉铁路；炮兵不能攻击铁路本身。开炮不消耗行动，所以打完后还能转向。", cell(2, 11)),
  say("选中炮兵", "炮击命中，蓝方炮兵被清掉。开炮不消耗本回合行动，所以还能调整炮口。点一下自己的炮兵。", cell(2, 8)),
  say("转向炮兵", "点「转向」。转向会消耗本回合行动，转完这一回合不能再开炮。", action("turn")),
  say("选择纵向", "选「纵向」。下一回合就能按新方向开火。教学会替你结束这一回合。", orient("vertical"), true),
  say("选中步兵", "现在演示补给和工兵。先点铁路上的这个步兵，再点「升级」。工兵能拆铁路和屏障；升级后的下一个己方回合起，每个己方回合都能爆炸，爆炸范围是自身加上下左右共 5 格，也可以一直留着不炸。", cell(2, 7)),
  say("升级为工兵", "升级会消耗本回合行动。点「升级」。", action("upgrade"), true),
  say("选中工兵", "升级完成。点一下工兵。", cell(2, 7)),
  say("拆除铁路", "点「拆铁路」。工兵每回合最多拆 2 格铁路或屏障，拆除不消耗行动。", action("demolishRail")),
  say("拆第一格", "先拆工兵左边的铁路。", cell(2, 6)),
  say("拆第二格", "再拆右边这格。拆完后，前方铁路和补给会断开。", cell(2, 8)),
  say("确认拆除", "点「确认拆除」。", action("demolishConfirm")),
  say("断补给的步兵", "点前方的步兵。它离开了补给链，会提示「脱离补给」，不能建造也不能行动。补给是整条链：大本营步兵→8 邻→铁路/步兵/要塞继续传导；断一格，后面就全断。", cell(2, 9)),
  say("重新接上补给", "选「铁路」，把断口补回来。接回后，断补给的炮兵要等到下一个己方回合才能开炮。", palette("railway")),
  say("补回左段", "点这格。", cell(2, 6)),
  say("补回右段", "再点这格，补给链重新接通。", cell(2, 8), true),
  say("利用要塞通行", "步兵可以沿己方要塞的十字通道穿过：要塞上下左右四格中，只要有一格站着己方已补给的步兵，另外三格就能建步兵；目标格本身仍要在补给内，斜角不行。选「步兵」。", palette("infantry")),
  say("要塞旁的步兵", "点要塞下方的格子。", cell(4, 9), true),
  say("选中要塞", "点一下要塞。", cell(3, 9)),
  say("展开要塞", "展开会清空周围 8 格里的所有棋子（包括自己的炮兵和步兵），但不拆铁路；它现在只剩 1 点生命，展开后生命保持原样，仍然保护周围 8 格。每座要塞各能展开一次。点「展开」。", action("expand"), true),
  say("重建前线步兵", "刚才的爆炸清掉了铁路上的步兵，铁路还在。选「步兵」，重新占住这个铁路格。", palette("infantry")),
  say("重建铁路步兵", "点这里。它会紧邻要塞，受要塞保护。", cell(2, 9), true),
  say("选择毒气发生器", "毒气发生器不能放在铁路上，要挨着己方被补给的步兵，每方最多 3 个。它每己方回合沿开口方向推进 1 格，最多 5 格；撞到要塞或棋盘边就停，进入毒气的步兵会立刻被移除。选「毒气」。", palette("poison")),
  say("放下毒气", "点这个空格。", cell(2, 10)),
  say("选择蔓延方向", "先朝右，让它沿蓝方铁路爬过去。毒气不破坏铁路，铁路照常传导补给；毒气格只阻断通行，步兵和炮兵都不能通过，也不能在上面建造或铺轨。", orient("right"), true),
  say("毒气怎么蔓延", "毒气每己方回合沿开口方向推进 1 格，最多 5 格；撞到要塞或棋盘边就停。它进不了要塞格，也不会从要塞另一侧穿出去。", null),
  say("毒气对单位和铁路", "步兵被毒气覆盖会立刻死亡；炮兵和毒气发生器会瘫痪，直到毒气消散。发生器被摧毁、转向或瘫痪后，旧毒气从最老的一格开始，每己方回合消散 1 格。", null),
  say("铁路推进", "毒气在慢慢铺开，你继续主攻。选「铁路」，从己方铁路往下方接。", palette("railway")),
  say("向下铺", "点这里。", cell(3, 6)),
  say("继续向下", "再点。", cell(4, 6)),
  say("第 3 格", "本回合 3 格铺满。", cell(5, 6), true),
  say("继续南下", "选「铁路」。", palette("railway")),
  say("铁路第七格", "点这里。", cell(6, 6)),
  say("铁路第八格", "继续。", cell(7, 6)),
  say("铁路第九格", "到前线这一行。", cell(8, 6), true),
  say("转向蓝方基地", "选「铁路」，沿第 8 行向右接。", palette("railway")),
  say("沿行推进", "点这里。", cell(8, 7)),
  say("继续", "再一格。", cell(8, 8)),
  say("逼近蓝方铁路", "第 3 格。蓝方在这里也铺过铁路，铁路是共有设施，接上后双方都能用。", cell(8, 9), true),
  say("在前线建炮", "选「炮兵」。", palette("artillery")),
  say("铁路上的前线炮", "点这个铁路格。", cell(8, 9)),
  say("炮口朝右", "选「横向」，火力区覆盖右侧 3 格。", orient("horizontal"), true),
  say("选中前线炮", "点一下这门炮，红色斜线就是它的火力区；接着直接点蓝方步兵开炮。", cell(8, 9)),
  say("打掉挡路步兵", "蓝方步兵站在铁路网上，挡住红方继续铺轨。点它。", cell(8, 11), true),
  say("接上蓝方铁路", "选「铁路」，把红方线路接到蓝方留下的空铁路上。", palette("railway")),
  say("共用铁路", "点这里。铁路没有归属，接上后红方补给可以沿蓝方铁路继续往前。", cell(8, 10), true),
  say("铁路远程建爆破兵", "前线已经接通。选「步兵」，在蓝方铁路末端建一名爆破兵。", palette("infantry")),
  say("放下爆破兵", "点这个铁路格。它紧挨蓝方大本营的一个步兵格。", cell(8, 15), true),
  say("选中爆破兵", "点它。", cell(8, 15)),
  say("步兵自爆", "普通步兵的爆炸不占工兵那套限制：点「爆炸」会立刻清掉自身和上下左右共 5 格，并拆掉这些格子上的铁路。这一下会打掉蓝方一个大本营步兵。", action("bomb"), true),
  say("补回被炸的铁路", "爆炸拆掉了 3 格铁路。选「铁路」，一次把缺口补回来。", palette("railway")),
  say("第一格", "点这里。", cell(8, 14)),
  say("第二格", "再点。", cell(8, 15)),
  say("第三格", "向下接一格，准备第二个爆破点。", cell(9, 15), true),
  say("第二名爆破兵", "选「步兵」，建在蓝方最后一个大本营步兵旁边。", palette("infantry")),
  say("放下第二名爆破兵", "点这个铁路格。", cell(9, 15), true),
  say("选中爆破兵", "点它。", cell(9, 15)),
  say("终结对局", "两个大本营步兵格都被清掉，红方获胜。点「爆炸」完成这局。胜利条件就是让敌方大本营两个步兵格上都不再有敌方步兵。", action("bomb")),
];
