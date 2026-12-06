/**
 * 极简 MQTT 3.1.1 客户端（只实现本项目要用的 QoS 0 子集）。
 *
 * 为什么不用 mqtt 包：只需要连接公共 WebSocket broker、订阅几个主题、
 * 发送保留消息与普通消息；自己写能少一个运行时依赖，也便于打包进桌面端。
 */

export type MqttStatus = "connecting" | "connected" | "reconnecting" | "closed";

export interface MqttOptions {
  /** 例如 wss://broker.emqx.io:8084/mqtt */
  url: string;
  /** 客户端 id，同一 broker 上必须唯一 */
  clientId: string;
  /** 断线时由 broker 代发的遗嘱主题（在线状态用） */
  willTopic: string;
  /** 遗嘱内容（空字符串表示清除保留消息） */
  willPayload?: string;
  /** 心跳秒数 */
  keepalive?: number;
  onMessage: (topic: string, payload: string) => void;
  onStatus: (status: MqttStatus) => void;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** WebSocket.send 要求 ArrayBuffer 视图；Uint8Array 的 buffer 可能带偏移，切片后再发 */
function bodyBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** 把字符串编码成 UTF-8 字节 */
function utf8(text: string): Uint8Array {
  return encoder.encode(text);
}

/** MQTT 的剩余长度是 7 位一组、最高位表示继续 */
function encodeLength(length: number): number[] {
  const bytes: number[] = [];
  let value = length;
  do {
    let digit = value % 128;
    value = Math.floor(value / 128);
    if (value > 0) digit |= 0x80;
    bytes.push(digit);
  } while (value > 0);
  return bytes;
}

/** 拼接固定头与可变部分 */
function packet(firstByte: number, body: Uint8Array): Uint8Array {
  const header = [firstByte, ...encodeLength(body.length)];
  const out = new Uint8Array(header.length + body.length);
  out.set(header, 0);
  out.set(body, header.length);
  return out;
}

/** 两字节长度 + 内容（MQTT 字符串格式） */
function mqttString(text: string): number[] {
  const bytes = utf8(text);
  return [(bytes.length >> 8) & 0xff, bytes.length & 0xff, ...bytes];
}

export class MqttClient {
  private readonly options: MqttOptions;
  private socket: WebSocket | null = null;
  private status: MqttStatus = "closed";
  private readonly subscriptions = new Map<string, number>();
  private readonly pendingPublishes: Uint8Array[] = [];
  private packetId = 1;
  private pingTimer = 0;
  private reconnectTimer = 0;
  private reconnectDelay = 1000;
  private lastInboundAt = 0;
  private closedByUser = false;

  constructor(options: MqttOptions) {
    this.options = options;
  }

  getStatus(): MqttStatus {
    return this.status;
  }

  isConnected(): boolean {
    return this.status === "connected";
  }

  /** 开始连接；重复调用无副作用 */
  connect(): void {
    if (this.socket !== null || this.closedByUser) return;
    this.setStatus("connecting");
    const socket = new WebSocket(this.options.url, ["mqtt"]);
    socket.binaryType = "arraybuffer";
    this.socket = socket;

    socket.onopen = () => {
      socket.send(bodyBuffer(this.buildConnect()));
    };

    socket.onmessage = (event: MessageEvent) => {
      if (!(event.data instanceof ArrayBuffer)) return;
      this.lastInboundAt = Date.now();
      this.handlePacket(new Uint8Array(event.data));
    };

    socket.onerror = () => {
      // onclose 会接着触发，这里只负责让状态尽快反映出来
    };

    socket.onclose = () => {
      this.socket = null;
      this.stopPing();
      if (this.closedByUser) {
        this.setStatus("closed");
        return;
      }
      this.setStatus("reconnecting");
      this.scheduleReconnect();
    };
  }

  /** 订阅主题（QoS 0）；断线重连后自动恢复 */
  subscribe(topic: string): void {
    this.subscriptions.set(topic, 1);
    if (this.status === "connected") this.sendSubscribe(topic);
  }

  /** 发送消息；retain=true 时 broker 会保留最后一条 */
  publish(topic: string, payload: string, retain = false): boolean {
    const body = new Uint8Array([...mqttString(topic), ...utf8(payload)]);
    const bytes = packet(retain ? 0x31 : 0x30, body);
    if (this.status !== "connected") {
      // 在线状态与房间快照靠重连后的重发恢复，这里只缓存普通消息，避免断线时丢操作
      if (!retain) {
        this.pendingPublishes.push(bytes);
        if (this.pendingPublishes.length > 64) this.pendingPublishes.shift();
      }
      return false;
    }
    this.socket?.send(bodyBuffer(bytes));
    return true;
  }

  /** 主动断开（不会再自动重连） */
  close(): void {
    this.closedByUser = true;
    this.stopPing();
    if (this.reconnectTimer !== 0) window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = 0;
    this.socket?.close();
    this.socket = null;
    this.setStatus("closed");
  }

  private setStatus(status: MqttStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.options.onStatus(status);
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== 0) return;
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(10000, Math.round(this.reconnectDelay * 1.6));
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = 0;
      this.connect();
    }, delay);
  }

  private buildConnect(): Uint8Array {
    const keepalive = this.options.keepalive ?? 30;
    const will = this.options.willTopic;
    const flags = 0x02 | 0x04 | 0x20; // 清理会话 + 遗嘱 + 遗嘱保留
    const body: number[] = [
      ...mqttString("MQTT"),
      4,
      flags,
      (keepalive >> 8) & 0xff,
      keepalive & 0xff,
      ...mqttString(this.options.clientId),
      ...mqttString(will),
      ...mqttString(this.options.willPayload ?? ""),
    ];
    return packet(0x10, new Uint8Array(body));
  }

  private sendSubscribe(topic: string): void {
    const id = this.packetId++;
    if (this.packetId > 0xffff) this.packetId = 1;
    const body = new Uint8Array([
      (id >> 8) & 0xff,
      id & 0xff,
      ...mqttString(topic),
      0,
    ]);
    this.socket?.send(bodyBuffer(packet(0x82, body)));
  }

  private startPing(): void {
    this.stopPing();
    const keepalive = this.options.keepalive ?? 30;
    this.pingTimer = window.setInterval(() => {
      if (this.status !== "connected") return;
      // 超过 1.5 个心跳没收到任何包，认为连接已经死了，主动重连
      if (Date.now() - this.lastInboundAt > keepalive * 1500) {
        this.socket?.close();
        return;
      }
      this.socket?.send(new Uint8Array([0xc0, 0x00]).buffer as ArrayBuffer);
    }, Math.max(5000, keepalive * 500));
  }

  private stopPing(): void {
    if (this.pingTimer !== 0) window.clearInterval(this.pingTimer);
    this.pingTimer = 0;
  }

  private handlePacket(bytes: Uint8Array): void {
    let offset = 0;
    while (offset < bytes.length) {
      const first = bytes[offset++];
      let length = 0;
      let multiplier = 1;
      let digit = 0;
      do {
        if (offset >= bytes.length) return;
        digit = bytes[offset++];
        length += (digit & 0x7f) * multiplier;
        multiplier *= 128;
      } while ((digit & 0x80) !== 0 && multiplier <= 128 * 128 * 128);
      if (offset + length > bytes.length) return;
      const type = first >> 4;
      if (type === 2) {
        // CONNACK：第二个字节是返回码
        const code = bytes[offset + 1];
        if (code !== 0) {
          this.setStatus("reconnecting");
          this.socket?.close();
          return;
        }
        this.reconnectDelay = 1000;
        this.setStatus("connected");
        for (const topic of this.subscriptions.keys()) this.sendSubscribe(topic);
        while (this.pendingPublishes.length > 0) {
          const queued = this.pendingPublishes.shift();
          if (queued) this.socket?.send(bodyBuffer(queued));
        }
        this.startPing();
      } else if (type === 3) {
        // PUBLISH（只处理 QoS 0/1）
        const qos = (first >> 1) & 0x03;
        let cursor = offset;
        if (cursor + 2 > offset + length) return;
        const topicLength = (bytes[cursor] << 8) | bytes[cursor + 1];
        cursor += 2;
        const topic = decoder.decode(bytes.subarray(cursor, cursor + topicLength));
        cursor += topicLength;
        if (qos > 0) cursor += 2;
        const payload = decoder.decode(bytes.subarray(cursor, offset + length));
        this.options.onMessage(topic, payload);
      }
      offset += length;
    }
  }
}
