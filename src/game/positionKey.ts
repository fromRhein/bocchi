import type { GameState } from "./game";

/**
 * 局面指纹：用于判断「机器人提前算好的计划」是否仍然对应当前局面。
 * 只包含会影响搜索结果的字段，不含提示文字、悔棋栈、音效队列这些噪声。
 */
export function positionKey(state: GameState): string {
  return JSON.stringify({
    board: state.board,
    currentPlayer: state.currentPlayer,
    turnUsed: state.turnUsed,
    demolitionUsed: state.demolitionUsed,
    firedArtillery: state.firedArtillery,
    movedArtillery: state.movedArtillery,
    deployedArtillery: state.deployedArtillery,
    turnedArtillery: state.turnedArtillery,
    outOfSupplyArtillery: state.outOfSupplyArtillery,
    resupplyLockedArtillery: state.resupplyLockedArtillery,
    turnNumber: state.turnNumber,
    serials: state.serials,
    winner: state.winner,
  });
}
