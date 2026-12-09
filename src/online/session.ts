import { configureBoard } from "../game/board";
import { createGame } from "../game/game";
import type { GameState } from "../game/game";
import type { Player } from "../game/types";
import { VERSION_LABEL } from "../version";
import { createTransport } from "./transport";
import type { OnlineTransport } from "./transport";
import {
  PROTOCOL_VERSION,
  TOPIC_PRESENCE_ALL,
  TOPIC_ROOM_ALL,
  TOPIC_ROOM_MSG_ALL,
  presenceTopic,
  randomId,
  roomMessageTopic,
  roomTopic,
} from "./protocol";
import type {
  InstantCommand,
  JoinRejection,
  OnlineEnvelope,
  OnlineEvent,
  OnlinePlayer,
  OnlineRoom,
  OnlineSettings,
  OnlineStart,
  TurnCommand,
} from "./protocol";
import { serializeInstant } from "./snapshot";

type Listener = (event: OnlineEvent) => void;

/** 心跳间隔：presence / 房间快照都靠它续命 */
const HEARTBEAT_MS = 15000;
/** 超过这个时间的在线状态与房间视为过期 */
const STALE_MS = 60000;

/**
 * 联机会话：包办 MQTT 连接、大厅发现、房间协商与消息转发。
 *
 * 房主是权威端：客人的操作以命令形式发来，房主在自己的引擎上执行，
 * 再把完整状态广播回去；客人只渲染房主状态，不自行推进游戏。
 */
export class OnlineSession {
  private readonly clientId = randomId(10);
  private mqtt: OnlineTransport | null = null;
  private listener: Listener | null = null;
  private nickname = "玩家";
  private room: OnlineRoom | null = null;
  private role: "host" | "guest" | "spectator" | null = null;
  private readonly presence = new Map<string, OnlinePlayer>();
  private readonly rooms = new Map<string, OnlineRoom>();
  private readonly spectators = new Map<string, string>();
  private pendingJoin: string | null = null;
  private pendingWatch: string | null = null;
  private roomPassword = "";
  private initialTurnState: GameState | null = null;
  /** 最近一次广播的局面：观战者中途加入时先补一份 */
  private lastTurnState: GameState | null = null;
  private lastInstantState: unknown = null;
  private heartbeat = 0;
  private disposed = false;

  /** 订阅会话事件（同一时间只保留一个监听者） */
  setListener(listener: Listener | null): void {
    this.listener = listener;
  }

  getId(): string {
    return this.clientId;
  }

  getRoom(): OnlineRoom | null {
    return this.room;
  }

  getRole(): "host" | "guest" | "spectator" | null {
    return this.role;
  }

  isSpectator(): boolean {
    return this.role === "spectator";
  }

  /** 房主界面用：当前观战者名单 */
  getSpectatorList(): { id: string; name: string }[] {
    return [...this.spectators.entries()].map(([id, name]) => ({ id, name }));
  }

  spectatorCount(): number {
    return this.spectators.size;
  }

  isHost(): boolean {
    return this.role === "host";
  }

  isGuest(): boolean {
    return this.role === "guest";
  }

  connect(nickname: string): void {
    this.nickname = nickname.trim() || "玩家";
    if (this.mqtt !== null) {
      this.publishPresence("idle");
      return;
    }
    const client = createTransport({
      clientId: this.clientId,
      willTopic: presenceTopic(this.clientId),
      willPayload: "",
      keepalive: 30,
      onStatus: (status) => {
        this.emit({ type: "status", status });
        if (status === "connected") {
          this.publishPresence(this.room === null ? "idle" : this.room.status === "playing" ? "playing" : "in-room");
          if (this.role === "host" && this.room !== null) this.publishRoom();
        }
      },
      onMessage: (topic, payload) => this.handleMessage(topic, payload),
    });
    this.mqtt = client;
    client.subscribe(TOPIC_PRESENCE_ALL);
    client.subscribe(TOPIC_ROOM_ALL);
    client.subscribe(TOPIC_ROOM_MSG_ALL);
    client.connect();
    this.heartbeat = window.setInterval(() => {
      this.publishPresence(this.room === null ? "idle" : this.room.status === "playing" ? "playing" : "in-room");
      if (this.role === "host" && this.room !== null) this.publishRoom();
      this.pruneLobby();
    }, HEARTBEAT_MS);
    window.addEventListener("pagehide", this.handlePageHide);
  }

  /** 创建房间；saveState 为房主选择的残局（仅回合制），password 只留在房主内存 */
  createRoom(settings: OnlineSettings, saveState: GameState | null, password = ""): void {
    if (this.mqtt === null) return;
    this.initialTurnState = saveState;
    this.roomPassword = password.trim();
    this.lastTurnState = null;
    this.lastInstantState = null;
    this.spectators.clear();
    const id = randomId(6);
    this.room = {
      id,
      name: this.nickname + "的房间",
      hostId: this.clientId,
      hostName: this.nickname,
      version: VERSION_LABEL,
      mode: settings.mode,
      boardRows: settings.boardRows,
      fog: settings.fog,
      tier: settings.tier,
      save: settings.save,
      firstPlayer: settings.firstPlayer,
      status: "open",
      hasPassword: this.roomPassword.length > 0,
      spectatorCount: 0,
      ts: Date.now(),
    };
    this.role = "host";
    this.publishRoom();
    this.publishPresence("in-room");
    this.emit({ type: "room", room: this.room, role: "host" });
  }

  /** 加入别人的房间（等房主回 join-ok）；有密码时一并带上 */
  joinRoom(roomId: string, password = ""): void {
    if (this.mqtt === null || this.room !== null) return;
    this.pendingJoin = roomId;
    this.send(roomId, "join", { version: VERSION_LABEL, password });
    this.emit({ type: "notice", text: "正在加入房间…" });
  }

  /** 申请观战：房主同意后进入只读对局 */
  watchRoom(roomId: string): void {
    if (this.mqtt === null || this.room !== null) return;
    this.pendingWatch = roomId;
    this.send(roomId, "watch", { version: VERSION_LABEL });
    this.emit({ type: "notice", text: "正在进入观战…" });
  }

  /** 客人表示已准备好 */
  ready(): void {
    if (this.room === null || this.role !== "guest") return;
    this.send(this.room.id, "ready", {});
  }

  /** 房主在客人加入后手动开始（准备消息也会自动触发一次） */
  startNow(): void {
    if (this.role !== "host" || this.room === null) return;
    if (this.room.guestId === undefined) return;
    this.beginStart();
  }

  /** 离开房间但不断开大厅连接 */
  leaveRoom(reason = ""): void {
    const room = this.room;
    if (room !== null) {
      this.send(room.id, "leave", { reason });
      if (this.role === "host") this.mqtt?.publish(roomTopic(room.id), "", true);
    }
    this.room = null;
    this.role = null;
    this.pendingJoin = null;
    this.pendingWatch = null;
    this.initialTurnState = null;
    this.roomPassword = "";
    this.spectators.clear();
    this.lastTurnState = null;
    this.lastInstantState = null;
    this.publishPresence("idle");
    this.emit({ type: "room", room: null, role: null });
  }

  /** 房主移除客人或观战者 */
  kick(id: string): void {
    const room = this.room;
    if (room === null || this.role !== "host") return;
    this.send(room.id, "kick", { reason: "房主移出了你" }, id);
    if (room.guestId === id) {
      room.guestId = undefined;
      room.guestName = undefined;
      room.status = "open";
      this.lastTurnState = null;
      this.lastInstantState = null;
      this.emit({ type: "left", reason: "对手已被移出房间" });
    } else if (this.spectators.delete(id)) {
      room.spectatorCount = this.spectators.size;
      this.emit({ type: "notice", text: "已移除一名观战者" });
    }
    this.publishRoom();
    this.emit({ type: "room", room, role: "host" });
  }

  /** 把观战者也移出房间（房主在房间页统一管理） */
  kickSpectators(): void {
    for (const id of [...this.spectators.keys()]) this.kick(id);
  }

  /** 房主广播回合制完整状态 */
  publishTurnState(state: GameState): void {
    if (this.room === null || this.role !== "host") return;
    this.lastTurnState = state;
    this.lastInstantState = null;
    this.send(this.room.id, "state", state);
  }

  /** 房主广播即时制快照 */
  publishInstantState(state: Parameters<typeof serializeInstant>[0]): void {
    if (this.room === null || this.role !== "host") return;
    const snapshot = serializeInstant(state);
    this.lastInstantState = snapshot;
    this.lastTurnState = null;
    this.send(this.room.id, "state", snapshot);
  }

  /** 发送聊天：先在自己的界面显示，再交给房主转发 */
  sendChat(text: string): void {
    const room = this.room;
    const clean = text.trim().slice(0, 200);
    if (room === null || clean === "") return;
    this.emit({ type: "chat", name: this.nickname, text: clean, fromSelf: true });
    this.send(room.id, "chat", { name: this.nickname, text: clean, originId: this.clientId });
  }

  /** 对手操作红点；观战者不发，只接收 */
  sendPointer(coord: { row: number; col: number }): void {
    const room = this.room;
    if (room === null) return;
    if (this.role === "host") {
      this.send(room.id, "pointer", { coord, side: room.hostSide ?? "red" });
    } else if (this.role === "guest") {
      this.send(room.id, "pointer", { coord, side: room.guestSide ?? "blue" });
    }
  }

  sendTurnCommand(command: TurnCommand): void {
    if (this.room === null || this.role !== "guest") return;
    this.send(this.room.id, "command", { mode: "turn", command });
  }

  sendInstantCommand(command: InstantCommand): void {
    if (this.room === null || this.role !== "guest") return;
    this.send(this.room.id, "command", { mode: "instant", command });
  }

  requestUndo(): void {
    if (this.room === null) return;
    this.send(this.room.id, "undo-request", {});
  }

  answerUndo(ok: boolean): void {
    if (this.room === null) return;
    this.send(this.room.id, "undo-answer", { ok });
  }

  /** 断开大厅连接（页面关闭/返回标题时） */
  close(): void {
    this.disposed = true;
    if (this.heartbeat !== 0) window.clearInterval(this.heartbeat);
    this.heartbeat = 0;
    window.removeEventListener("pagehide", this.handlePageHide);
    if (this.room !== null) this.leaveRoom("离开");
    this.mqtt?.close();
    this.mqtt = null;
  }

  private readonly handlePageHide = (): void => {
    if (this.room !== null && this.role === "host") {
      this.mqtt?.publish(roomTopic(this.room.id), "", true);
    }
    this.publishPresence("idle");
  };

  private emit(event: OnlineEvent): void {
    this.listener?.(event);
  }

  private publishPresence(state: OnlinePlayer["state"]): void {
    if (this.mqtt === null || this.disposed) return;
    const player: OnlinePlayer = {
      id: this.clientId,
      name: this.nickname,
      version: VERSION_LABEL,
      state,
      roomId: this.room?.id,
      ts: Date.now(),
    };
    this.mqtt.publish(presenceTopic(this.clientId), JSON.stringify(player), true);
  }

  private publishRoom(): void {
    if (this.mqtt === null || this.room === null) return;
    this.room.ts = Date.now();
    this.mqtt.publish(roomTopic(this.room.id), JSON.stringify(this.room), true);
  }

  private send(roomId: string, kind: OnlineEnvelope["kind"], data: unknown, to?: string): void {
    if (this.mqtt === null) return;
    const envelope: OnlineEnvelope = {
      v: PROTOCOL_VERSION,
      from: this.clientId,
      fromName: this.nickname,
      to,
      kind,
      data,
    };
    this.mqtt.publish(roomMessageTopic(roomId), JSON.stringify(envelope));
  }

  private handleMessage(topic: string, payload: string): void {
    if (payload === "") {
      // 保留消息被清空 = 对方下线或房间关闭，要从列表里摘掉
      if (topic.startsWith("bocchi/v1/cn/presence/")) {
        const id = topic.slice(topic.lastIndexOf("/") + 1);
        if (this.presence.delete(id)) this.emit({ type: "presence", players: this.visiblePlayers() });
      } else if (topic.startsWith("bocchi/v1/cn/room/") && !topic.endsWith("/msg")) {
        const id = topic.slice(topic.lastIndexOf("/") + 1);
        if (this.rooms.delete(id)) this.emit({ type: "rooms", rooms: this.visibleRooms() });
      }
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return;
    }
    if (topic.startsWith("bocchi/v1/cn/presence/")) {
      const player = parsed as OnlinePlayer;
      if (player.id === this.clientId) return;
      this.presence.set(player.id, player);
      this.emit({ type: "presence", players: this.visiblePlayers() });
      return;
    }
    if (topic.endsWith("/msg")) {
      this.handleEnvelope(parsed as OnlineEnvelope);
      return;
    }
    if (topic.startsWith("bocchi/v1/cn/room/")) {
      const room = parsed as OnlineRoom;
      if (room.hostId === this.clientId) return;
      this.rooms.set(room.id, room);
      this.emit({ type: "rooms", rooms: this.visibleRooms() });
    }
  }

  private handleEnvelope(envelope: OnlineEnvelope): void {
    if (envelope.v !== PROTOCOL_VERSION) {
      this.emit({ type: "version", peerVersion: "协议 " + envelope.v });
      return;
    }
    if (envelope.to !== undefined && envelope.to !== this.clientId) return;
    // 房间消息会回显给发送方，自己发出的信封直接忽略
    if (envelope.from === this.clientId) return;
    const room = this.room;
    if (room === null) {
      if (envelope.kind === "join-ok") {
        const joined = envelope.data as OnlineRoom;
        if (this.pendingJoin !== null && joined.id !== this.pendingJoin) return;
        this.room = joined;
        this.role = "guest";
        this.pendingJoin = null;
        this.publishPresence("in-room");
        this.emit({ type: "room", room: joined, role: "guest" });
      } else if (envelope.kind === "watch-ok") {
        const joined = envelope.data as OnlineRoom;
        if (this.pendingWatch !== null && joined.id !== this.pendingWatch) return;
        this.room = joined;
        this.role = "spectator";
        this.pendingWatch = null;
        this.publishPresence("in-room");
        this.emit({ type: "room", room: joined, role: "spectator" });
        this.emit({ type: "notice", text: "已进入观战" });
      } else if (envelope.kind === "join-reject") {
        const rejection = envelope.data as JoinRejection;
        this.pendingJoin = null;
        this.pendingWatch = null;
        if (rejection.reason === "version") {
          this.emit({ type: "version", peerVersion: rejection.version ?? "未知版本" });
        } else if (rejection.reason === "password") {
          this.emit({ type: "notice", text: "房间密码不正确" });
        } else {
          this.emit({ type: "notice", text: rejection.reason === "full" ? "房间已经满了" : "房间已关闭" });
        }
      }
      return;
    }
    switch (envelope.kind) {
      case "join":
        this.handleJoin(envelope);
        break;
      case "watch":
        this.handleWatch(envelope);
        break;
      case "join-ok":
        break;
      case "ready":
        if (this.role === "host" && room.guestId === envelope.from) {
          room.status = "playing";
          this.publishRoom();
          this.publishPresence("playing");
          this.beginStart();
        }
        break;
      case "start":
        if (this.role === "guest" || this.role === "spectator") {
          // 握手消息里带执方；客人要把它记进房间，后续 pointer 过滤才知道谁是房主
          const start = envelope.data as OnlineStart;
          room.hostSide = start.hostSide;
          room.guestSide = start.guestSide;
          room.status = "playing";
          this.publishPresence(this.role === "spectator" ? "in-room" : "playing");
          this.emit({ type: "start", start });
        }
        break;
      case "watch-start":
        if (this.role === "spectator" && envelope.from === room.hostId) {
          const start = envelope.data as OnlineStart;
          room.hostSide = start.hostSide;
          room.guestSide = start.guestSide;
          room.status = "playing";
          this.emit({ type: "start", start });
        }
        break;
      case "state":
        if ((this.role === "guest" || this.role === "spectator") && envelope.from === room.hostId) {
          this.emit({ type: "state", state: envelope.data });
        }
        break;
      case "kick":
        if (envelope.to === this.clientId) {
          this.room = null;
          this.role = null;
          this.publishPresence("idle");
          this.emit({ type: "room", room: null, role: null });
          this.emit({ type: "left", reason: (envelope.data as { reason?: string }).reason ?? "你已被移出房间" });
        }
        break;
      case "chat": {
        const chat = envelope.data as { name?: string; text?: string; originId?: string };
        // 自己发的聊天在发送时已经本地显示，房主转发回来不要再显示一次
        if (chat.originId === this.clientId) break;
        if (this.role === "host") {
          // 房主转发给所有人，再显示在自己的聊天窗里
          this.send(room.id, "chat", chat);
          this.emit({
            type: "chat",
            name: chat.name ?? envelope.fromName,
            text: chat.text ?? "",
            fromSelf: false,
          });
        } else {
          this.emit({
            type: "chat",
            name: chat.name ?? envelope.fromName,
            text: chat.text ?? "",
            fromSelf: chat.originId === this.clientId,
          });
        }
        break;
      }
      case "pointer": {
        const pointer = envelope.data as { coord?: { row: number; col: number }; side?: Player; originId?: string };
        if (pointer.coord === undefined || pointer.side === undefined) break;
        if (this.role === "host") {
          const side = room.guestSide ?? pointer.side;
          this.emit({ type: "pointer", coord: pointer.coord, side });
          // 观战者要同时看到双方红点
          for (const id of this.spectators.keys()) {
            this.send(room.id, "pointer", { coord: pointer.coord, side, originId: envelope.from }, id);
          }
        } else if (this.role === "guest") {
          if (pointer.side !== room.hostSide) break;
          this.emit({ type: "pointer", coord: pointer.coord, side: pointer.side });
        } else if (this.role === "spectator") {
          this.emit({ type: "pointer", coord: pointer.coord, side: pointer.side });
        }
        break;
      }
      case "command":
        if (this.role === "host" && envelope.from === room.guestId) {
          const data = envelope.data as
            | { mode: "turn"; command: TurnCommand }
            | { mode: "instant"; command: InstantCommand };
          this.emit({ type: "command", command: data.command, from: envelope.from });
        }
        break;
      case "undo-request":
        this.emit({ type: "undo-request", from: envelope.fromName });
        break;
      case "undo-answer":
        this.emit({ type: "undo-answer", ok: Boolean((envelope.data as { ok?: boolean }).ok) });
        break;
      case "leave":
        this.handleLeave(envelope);
        break;
      default:
        break;
    }
  }

  private handleJoin(envelope: OnlineEnvelope): void {
    const room = this.room;
    if (room === null || this.role !== "host") return;
    if (room.status !== "open" || room.guestId !== undefined) {
      this.send(room.id, "join-reject", { reason: "full" } satisfies JoinRejection, envelope.from);
      return;
    }
    const joinData = envelope.data as { version?: string; password?: string };
    if (room.hasPassword === true && (joinData.password ?? "") !== this.roomPassword) {
      this.send(
        room.id,
        "join-reject",
        { reason: "password" } satisfies JoinRejection,
        envelope.from,
      );
      return;
    }
    const peerVersion = joinData.version;
    if (peerVersion !== VERSION_LABEL) {
      this.send(
        room.id,
        "join-reject",
        { reason: "version", version: peerVersion ?? "未知版本" } satisfies JoinRejection,
        envelope.from,
      );
      return;
    }
    room.guestId = envelope.from;
    room.guestName = envelope.fromName;
    room.status = "waiting";
    this.publishRoom();
    this.send(room.id, "join-ok", room, envelope.from);
    this.emit({ type: "room", room, role: "host" });
    this.emit({ type: "notice", text: envelope.fromName + " 加入了房间" });
  }

  /** 观战申请：只读加入，房主负责补当前局面 */
  private handleWatch(envelope: OnlineEnvelope): void {
    const room = this.room;
    if (room === null || this.role !== "host") return;
    if ((envelope.data as { version?: string }).version !== VERSION_LABEL) {
      this.send(
        room.id,
        "join-reject",
        { reason: "version", version: (envelope.data as { version?: string }).version ?? "未知版本" },
        envelope.from,
      );
      return;
    }
    if (envelope.from === room.guestId || this.spectators.has(envelope.from)) {
      this.send(room.id, "watch-ok", room, envelope.from);
      if (this.spectators.has(envelope.from) && room.status === "playing") {
        this.send(room.id, "watch-start", this.spectatorStart(), envelope.from);
      }
      return;
    }
    this.spectators.set(envelope.from, envelope.fromName);
    room.spectatorCount = this.spectators.size;
    this.publishRoom();
    this.send(room.id, "watch-ok", room, envelope.from);
    if (room.status === "playing") {
      this.send(room.id, "watch-start", this.spectatorStart(), envelope.from);
    }
    this.emit({ type: "room", room, role: "host" });
    this.emit({ type: "notice", text: envelope.fromName + " 进入观战" });
  }

  /** 观战开局包：沿用房主已经抽好的执方与最近局面 */
  private spectatorStart(): OnlineStart {
    const room = this.room;
    if (room === null) throw new Error("不在房间里");
    return {
      settings: {
        mode: room.mode,
        boardRows: room.boardRows,
        fog: room.fog,
        tier: room.tier,
        save: room.save,
        firstPlayer: room.firstPlayer,
      },
      hostSide: room.hostSide ?? "red",
      guestSide: room.guestSide ?? "blue",
      firstPlayer: room.firstPlayer,
      hostName: room.hostName,
      guestName: room.guestName ?? "对手",
      turnState: room.mode === "turn" ? this.lastTurnState : null,
      instantState: room.mode === "instant" ? this.lastInstantState : undefined,
      spectator: true,
    };
  }

  private handleLeave(envelope: OnlineEnvelope): void {
    const room = this.room;
    if (room === null) return;
    if (this.role === "host" && envelope.from === room.guestId) {
      room.guestId = undefined;
      room.guestName = undefined;
      room.status = "open";
      this.lastTurnState = null;
      this.lastInstantState = null;
      this.publishRoom();
      this.emit({ type: "room", room, role: "host" });
      this.emit({ type: "left", reason: "对手离开了房间" });
    } else if (this.role === "host" && this.spectators.delete(envelope.from)) {
      room.spectatorCount = this.spectators.size;
      this.publishRoom();
      this.emit({ type: "room", room, role: "host" });
    } else if ((this.role === "guest" || this.role === "spectator") && envelope.from === room.hostId) {
      this.room = null;
      this.role = null;
      this.publishPresence("idle");
      this.emit({ type: "room", room: null, role: null });
      this.emit({ type: "left", reason: "房主离开了房间" });
    }
  }

  /** 房主真正开始一局：抽签执方，残局存档则指定先手 */
  private beginStart(): void {
    const room = this.room;
    if (room === null || this.role !== "host" || room.guestId === undefined) return;
    // 已经开过局就不再重复开局（重复的 ready 消息会触发两次 beginStart）
    if (room.status === "playing") return;
    const hostSide: Player = Math.random() < 0.5 ? "red" : "blue";
    const guestSide: Player = hostSide === "red" ? "blue" : "red";
    room.hostSide = hostSide;
    room.guestSide = guestSide;
    const firstPlayer: Player = room.save ? room.firstPlayer : "red";
    let turnState: GameState | null = null;
    if (room.mode === "turn") {
      if (room.save && this.initialTurnState !== null) {
        turnState = JSON.parse(JSON.stringify(this.initialTurnState)) as GameState;
        configureBoard(turnState.board.length);
        turnState.winner = null;
        turnState.currentPlayer = firstPlayer;
        turnState.message = "联机对局开始（残局）：" + (firstPlayer === "red" ? "红方" : "蓝方") + "先手";
        turnState.events = [];
      } else {
        turnState = createGame(room.boardRows);
        turnState.currentPlayer = firstPlayer;
        turnState.message = "联机对局开始：" + (firstPlayer === "red" ? "红方" : "蓝方") + "先手";
      }
    }
    const start: OnlineStart = {
      settings: {
        mode: room.mode,
        boardRows: room.boardRows,
        fog: room.fog,
        tier: room.tier,
        save: room.save,
        firstPlayer: room.firstPlayer,
      },
      hostSide,
      guestSide,
      firstPlayer,
      hostName: room.hostName,
      guestName: room.guestName ?? "对手",
      turnState,
    };
    this.lastTurnState = turnState;
    this.lastInstantState = null;
    room.status = "playing";
    room.spectatorCount = this.spectators.size;
    this.publishRoom();
    this.publishPresence("playing");
    this.send(room.id, "start", start, room.guestId);
    for (const id of this.spectators.keys()) {
      this.send(room.id, "start", { ...start, spectator: true }, id);
    }
    this.emit({ type: "start", start });
  }

  private visiblePlayers(): OnlinePlayer[] {
    const now = Date.now();
    const list: OnlinePlayer[] = [];
    for (const [id, player] of this.presence) {
      if (now - player.ts > STALE_MS) {
        this.presence.delete(id);
        continue;
      }
      list.push(player);
    }
    return list.sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  private visibleRooms(): OnlineRoom[] {
    const now = Date.now();
    const list: OnlineRoom[] = [];
    for (const [id, room] of this.rooms) {
      if (now - room.ts > STALE_MS) {
        this.rooms.delete(id);
        continue;
      }
      list.push(room);
    }
    return list.sort((a, b) => b.ts - a.ts);
  }

  private pruneLobby(): void {
    this.emit({ type: "presence", players: this.visiblePlayers() });
    this.emit({ type: "rooms", rooms: this.visibleRooms() });
  }
}
