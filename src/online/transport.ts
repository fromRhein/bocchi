import { BROKERS } from "./protocol";
import { MqttClient } from "./mqtt";
import type { MqttStatus } from "./mqtt";

/** 联机传输层：网页走 WebSocket，桌面端走主进程的 TCP/TLS */
export interface OnlineTransport {
  getStatus(): MqttStatus;
  isConnected(): boolean;
  connect(): void;
  subscribe(topic: string): void;
  publish(topic: string, payload: string, retain?: boolean): boolean;
  close(): void;
}

export interface TransportOptions {
  clientId: string;
  willTopic: string;
  willPayload?: string;
  keepalive?: number;
  onMessage: (topic: string, payload: string) => void;
  onStatus: (status: MqttStatus) => void;
}

type DesktopBridge = NonNullable<NonNullable<Window["bocchiDesktop"]>["online"]>;

/**
 * 桌面端传输：真正的 MQTT 连接在 Electron 主进程里（TCP 8883），
 * 页面只负责把订阅/发布转成 IPC。这样不会被浏览器端口封锁影响。
 */
class DesktopTransport implements OnlineTransport {
  private readonly bridge: DesktopBridge;
  private readonly options: TransportOptions;
  private status: MqttStatus = "closed";
  private started = false;
  private readonly subscriptions = new Set<string>();
  private readonly pending: { topic: string; payload: string; retain: boolean }[] = [];

  constructor(bridge: DesktopBridge, options: TransportOptions) {
    this.bridge = bridge;
    this.options = options;
    bridge.onStatus((payload) => {
      const status = payload.status as MqttStatus;
      if (status === "connected" && this.status !== "connected") {
        // 重连成功后把订阅补上（主进程其实也记着，这里防御性重发）
        for (const topic of this.subscriptions) bridge.subscribe(topic);
        while (this.pending.length > 0) {
          const item = this.pending.shift();
          if (item) bridge.publish(item.topic, item.payload, item.retain);
        }
      }
      this.status = status;
      this.options.onStatus(status);
    });
    bridge.onMessage((payload) => {
      this.options.onMessage(payload.topic, payload.payload);
    });
  }

  getStatus(): MqttStatus {
    return this.status;
  }

  isConnected(): boolean {
    return this.status === "connected";
  }

  connect(): void {
    this.started = true;
    void this.bridge.connect({
      clientId: this.options.clientId,
      willTopic: this.options.willTopic,
      willPayload: this.options.willPayload ?? "",
      keepalive: this.options.keepalive ?? 30,
    });
    for (const topic of this.subscriptions) this.bridge.subscribe(topic);
  }

  subscribe(topic: string): void {
    this.subscriptions.add(topic);
    if (this.started) this.bridge.subscribe(topic);
  }

  publish(topic: string, payload: string, retain = false): boolean {
    if (!this.started) {
      if (!retain) this.pending.push({ topic, payload, retain });
      return false;
    }
    this.bridge.publish(topic, payload, retain);
    return this.status === "connected";
  }

  close(): void {
    this.bridge.close();
    this.status = "closed";
  }
}

/** 按运行环境选择传输层：桌面端优先，网页端回退到公共 WebSocket broker */
export function createTransport(options: TransportOptions): OnlineTransport {
  const bridge = window.bocchiDesktop?.online;
  if (bridge) return new DesktopTransport(bridge, options);
  return new MqttClient({ url: BROKERS[0], ...options });
}
