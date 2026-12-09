import type { ActionKind, GameState } from "../game/game";
import type { BuildChoice, Coord, Direction8, Orientation, Player } from "../game/types";

/** 协议版本：消息结构变化时递增，双方不一致直接拒绝联机 */
export const PROTOCOL_VERSION = 1;

/** 公共 MQTT over WebSocket broker（按顺序尝试） */
export const BROKERS = [
  "wss://broker.emqx.io:8084/mqtt",
  "wss://broker.hivemq.com:8884/mqtt",
  "wss://test.mosquitto.org:8081/mqtt",
];

/** 主题根：地区固定 cn，版本变化时整体升级 */
export const TOPIC_ROOT = "bocchi/v1/cn";

export const TOPIC_PRESENCE_ALL = TOPIC_ROOT + "/presence/+";
export const TOPIC_ROOM_ALL = TOPIC_ROOT + "/room/+";
export const TOPIC_ROOM_MSG_ALL = TOPIC_ROOT + "/room/+/msg";

export function presenceTopic(id: string): string {
  return TOPIC_ROOT + "/presence/" + id;
}

export function roomTopic(id: string): string {
  return TOPIC_ROOT + "/room/" + id;
}

export function roomMessageTopic(id: string): string {
  return TOPIC_ROOT + "/room/" + id + "/msg";
}

/** 联机设置：由房主在创建房间时决定 */
export interface OnlineSettings {
  mode: "turn" | "instant";
  boardRows: number;
  fog: boolean;
  tier: 0 | 1 | 2;
  /** 是否从残局存档开始（仅回合制） */
  save: boolean;
  /** 启用存档时由房主指定先手方 */
  firstPlayer: Player;
}

/** 在线玩家（retained 心跳） */
export interface OnlinePlayer {
  id: string;
  name: string;
  version: string;
  state: "idle" | "in-room" | "playing";
  roomId?: string;
  ts: number;
}

/** 房间快照（retained） */
export interface OnlineRoom {
  id: string;
  name: string;
  hostId: string;
  hostName: string;
  version: string;
  mode: "turn" | "instant";
  boardRows: number;
  fog: boolean;
  tier: 0 | 1 | 2;
  save: boolean;
  firstPlayer: Player;
  status: "open" | "waiting" | "playing";
  guestId?: string;
  guestName?: string;
  /** 房间是否设了密码；密码本身只留在房主内存里 */
  hasPassword?: boolean;
  /** 房主/客人执方，观战者进来时用来区分红点 */
  hostSide?: Player;
  guestSide?: Player;
  /** 观战人数 */
  spectatorCount?: number;
  ts: number;
}

/** 版本不一致时拒绝加入的附加信息 */
export interface JoinRejection {
  reason: "version" | "full" | "closed" | "password";
  version?: string;
}

/** 房间内的消息信封 */
export interface OnlineEnvelope {
  v: number;
  from: string;
  fromName: string;
  to?: string;
  kind:
    | "join"
    | "join-ok"
    | "join-reject"
    | "ready"
    | "start"
    | "command"
    | "state"
    | "undo-request"
    | "undo-answer"
    | "watch"
    | "watch-ok"
    | "watch-start"
    | "kick"
    | "chat"
    | "pointer"
    | "leave";
  data?: unknown;
}

/** 开局信息：双方执方、先手与回合制初始局面 */
export interface OnlineStart {
  settings: OnlineSettings;
  hostSide: Player;
  guestSide: Player;
  firstPlayer: Player;
  hostName: string;
  guestName: string;
  /** 回合制初始局面；即时制为 null */
  turnState: GameState | null;
  /** 即时制观战/中途加入时附带的当前快照 */
  instantState?: unknown;
  /** 观战者收到的开局信息（不能操作） */
  spectator?: boolean;
}

export interface TurnCommand {
  type: "select" | "cell" | "end" | "action" | "orientation" | "demolish" | "cancel" | "fire-at";
  choice?: BuildChoice;
  coord?: Coord;
  action?: ActionKind;
  value?: Orientation | Direction8;
}

export type InstantActionName =
  | "fire"
  | "move"
  | "turn"
  | "upgrade"
  | "bomb"
  | "expand"
  | "demolish";

/** 即时制命令：客人只发操作意图，房主执行后广播快照 */
export type InstantCommand =
  | { type: "place"; choice: BuildChoice; coord: Coord; orientation: Orientation; facing: Direction8 }
  | { type: "fire"; from: Coord; target: Coord }
  | { type: "move"; from: Coord; target: Coord }
  | { type: "demolish"; from: Coord; target: Coord }
  | { type: "turn"; coord: Coord }
  | { type: "upgrade"; coord: Coord }
  | { type: "bomb"; coord: Coord }
  | { type: "expand"; coord: Coord }
  | { type: "turn-gas"; coord: Coord; facing: Direction8 }
  | { type: "pause" }
  | { type: "speed"; delta: number };

export type OnlineEvent =
  | { type: "status"; status: "connecting" | "connected" | "reconnecting" | "closed" }
  | { type: "notice"; text: string }
  | { type: "presence"; players: OnlinePlayer[] }
  | { type: "rooms"; rooms: OnlineRoom[] }
  | { type: "room"; room: OnlineRoom | null; role: "host" | "guest" | "spectator" | null }
  | { type: "start"; start: OnlineStart }
  | { type: "state"; state: unknown }
  | { type: "command"; command: TurnCommand | InstantCommand; from: string }
  | { type: "undo-request"; from: string }
  | { type: "undo-answer"; ok: boolean }
  | { type: "watch-ok"; room: OnlineRoom }
  | { type: "chat"; name: string; text: string; fromSelf: boolean }
  | { type: "pointer"; coord: Coord; side: Player }
  | { type: "left"; reason: string }
  | { type: "version"; peerVersion: string };

/** 生成短 id，用于客户端与房间号（避免公共 broker 上撞名） */
export function randomId(length = 8): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let text = "";
  for (const byte of bytes) text += alphabet[byte % alphabet.length];
  return text;
}
