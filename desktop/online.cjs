// 桌面端联机通道：在 Electron 主进程里用 TCP/TLS 直接连 MQTT broker。
// 浏览器只能走 WebSocket（8083/8084 端口常被网络封掉），桌面端走 1883/8883 更稳。
const net = require("node:net");
const tls = require("node:tls");

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// 优先国内/就近节点；失败自动换下一个
const BROKERS = [
  { host: "mqttyyc.top", port: 8883, tls: true },
  { host: "broker.emqx.io", port: 8883, tls: true },
  { host: "broker.hivemq.com", port: 8883, tls: true },
  { host: "test.mosquitto.org", port: 8883, tls: true },
];

function utf8(text) {
  return encoder.encode(text);
}

function encodeLength(length) {
  const bytes = [];
  let value = length;
  do {
    let digit = value % 128;
    value = Math.floor(value / 128);
    if (value > 0) digit |= 0x80;
    bytes.push(digit);
  } while (value > 0);
  return bytes;
}

function packet(firstByte, body) {
  const header = [firstByte, ...encodeLength(body.length)];
  const out = new Uint8Array(header.length + body.length);
  out.set(header, 0);
  out.set(body, header.length);
  return out;
}

function mqttString(text) {
  const bytes = utf8(text);
  return [(bytes.length >> 8) & 0xff, bytes.length & 0xff, ...bytes];
}

/**
 * 极简 MQTT 3.1.1 客户端（QoS 0）。
 * onMessage(topic, payload) / onStatus(status) 由调用方提供；
 * status 取值与网页端一致：connecting / connected / reconnecting / closed。
 */
class TcpMqttClient {
  constructor(options) {
    this.options = options;
    this.socket = null;
    this.status = "closed";
    this.subscriptions = new Set();
    this.pendingPublishes = [];
    this.pingTimer = 0;
    this.reconnectTimer = 0;
    this.reconnectDelay = 1000;
    this.lastInboundAt = 0;
    this.closedByUser = false;
    this.brokerIndex = 0;
    this.brokerFailures = 0;
    this.buffer = Buffer.alloc(0);
    this.currentBroker = null;
  }

  getStatus() {
    return this.status;
  }

  isConnected() {
    return this.status === "connected";
  }

  getBrokerLabel() {
    if (!this.currentBroker) return "";
    return this.currentBroker.host + ":" + this.currentBroker.port;
  }

  connect() {
    if (this.socket !== null || this.closedByUser) return;
    const broker = BROKERS[this.brokerIndex % BROKERS.length];
    this.currentBroker = broker;
    this.setStatus(this.status === "closed" ? "connecting" : "reconnecting");
    const socket = broker.tls
      ? tls.connect({ host: broker.host, port: broker.port, servername: broker.host, rejectUnauthorized: false })
      : net.connect({ host: broker.host, port: broker.port });
    this.socket = socket;
    socket.setNoDelay(true);
    this.buffer = Buffer.alloc(0);

    const connectTimeout = setTimeout(() => {
      if (this.socket !== socket) return;
      try {
        socket.destroy();
      } catch {}
    }, 8000);

    const onOpen = () => {
      clearTimeout(connectTimeout);
      try {
        socket.write(Buffer.from(this.buildConnect()));
      } catch {}
    };
    if (broker.tls) socket.once("secureConnect", onOpen);
    else socket.once("connect", onOpen);

    socket.on("data", (chunk) => {
      this.lastInboundAt = Date.now();
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.drainBuffer();
    });
    socket.on("error", () => {
      // close 事件随后触发，这里只负责让状态尽快更新
    });
    socket.on("close", () => {
      clearTimeout(connectTimeout);
      if (this.socket !== socket) return;
      this.socket = null;
      this.stopPing();
      if (this.closedByUser) {
        this.setStatus("closed");
        return;
      }
      // 没拿到 CONNACK 就断开，说明这个 broker 不可用，换下一个
      if (this.status !== "connected") {
        this.brokerIndex += 1;
        this.brokerFailures += 1;
      } else {
        this.brokerFailures += 1;
        if (this.brokerFailures >= 2) {
          this.brokerIndex += 1;
          this.brokerFailures = 0;
        }
      }
      this.setStatus("reconnecting");
      this.scheduleReconnect();
    });
  }

  subscribe(topic) {
    this.subscriptions.add(topic);
    if (this.status === "connected") this.sendSubscribe(topic);
  }

  publish(topic, payload, retain = false) {
    const body = new Uint8Array([...mqttString(topic), ...utf8(payload)]);
    const bytes = packet(retain ? 0x31 : 0x30, body);
    if (this.status !== "connected") {
      if (!retain) {
        this.pendingPublishes.push(bytes);
        if (this.pendingPublishes.length > 64) this.pendingPublishes.shift();
      }
      return false;
    }
    try {
      this.socket.write(Buffer.from(bytes));
      return true;
    } catch {
      return false;
    }
  }

  close() {
    this.closedByUser = true;
    this.stopPing();
    if (this.reconnectTimer !== 0) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = 0;
    if (this.socket) {
      try {
        this.socket.end();
      } catch {}
    }
    this.socket = null;
    this.setStatus("closed");
  }

  setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    this.options.onStatus(status);
  }

  scheduleReconnect() {
    if (this.reconnectTimer !== 0) return;
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(10000, Math.round(this.reconnectDelay * 1.6));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = 0;
      this.connect();
    }, delay);
  }

  buildConnect() {
    const keepalive = this.options.keepalive || 30;
    const flags = 0x02 | 0x04 | 0x20;
    const body = [
      ...mqttString("MQTT"),
      4,
      flags,
      (keepalive >> 8) & 0xff,
      keepalive & 0xff,
      ...mqttString(this.options.clientId),
      ...mqttString(this.options.willTopic),
      ...mqttString(this.options.willPayload || ""),
    ];
    return packet(0x10, new Uint8Array(body));
  }

  sendSubscribe(topic) {
    const body = new Uint8Array([0x00, 0x01, ...mqttString(topic), 0]);
    try {
      this.socket.write(Buffer.from(packet(0x82, body)));
    } catch {}
  }

  startPing() {
    this.stopPing();
    const keepalive = this.options.keepalive || 30;
    this.pingTimer = setInterval(() => {
      if (this.status !== "connected") return;
      if (Date.now() - this.lastInboundAt > keepalive * 1500) {
        try {
          this.socket.destroy();
        } catch {}
        return;
      }
      try {
        this.socket.write(Buffer.from([0xc0, 0x00]));
      } catch {}
    }, Math.max(5000, keepalive * 500));
  }

  stopPing() {
    if (this.pingTimer !== 0) clearInterval(this.pingTimer);
    this.pingTimer = 0;
  }

  drainBuffer() {
    for (;;) {
      if (this.buffer.length < 2) return;
      let length = 0;
      let multiplier = 1;
      let offset = 1;
      let digit = 0;
      do {
        if (offset >= this.buffer.length) return;
        digit = this.buffer[offset++];
        length += (digit & 0x7f) * multiplier;
        multiplier *= 128;
      } while ((digit & 0x80) !== 0 && multiplier <= 128 * 128 * 128);
      if (this.buffer.length < offset + length) return;
      const first = this.buffer[0];
      const body = this.buffer.subarray(offset, offset + length);
      this.handlePacket(first, body);
      this.buffer = this.buffer.subarray(offset + length);
    }
  }

  handlePacket(first, body) {
    const type = first >> 4;
    if (type === 2) {
      const code = body[1];
      if (code !== 0) {
        try {
          this.socket.destroy();
        } catch {}
        return;
      }
      this.reconnectDelay = 1000;
      this.brokerFailures = 0;
      this.setStatus("connected");
      this.lastInboundAt = Date.now();
      for (const topic of this.subscriptions) this.sendSubscribe(topic);
      while (this.pendingPublishes.length > 0) {
        const queued = this.pendingPublishes.shift();
        try {
          this.socket.write(Buffer.from(queued));
        } catch {}
      }
      this.startPing();
    } else if (type === 3) {
      const qos = (first >> 1) & 0x03;
      let cursor = 0;
      if (body.length < 2) return;
      const topicLength = (body[cursor] << 8) | body[cursor + 1];
      cursor += 2;
      if (cursor + topicLength > body.length) return;
      const topic = body.subarray(cursor, cursor + topicLength).toString("utf8");
      cursor += topicLength;
      if (qos > 0) cursor += 2;
      const payload = body.subarray(cursor).toString("utf8");
      this.options.onMessage(topic, payload);
    }
  }
}

/** 在主进程注册联机 IPC；同一个窗口只保留一个客户端 */
function registerOnlineIpc(ipcMain, getWindow) {
  let client = null;
  const send = (channel, payload) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };

  ipcMain.handle("bocchi:online-connect", (_event, options) => {
    if (client) client.close();
    const safe = options && typeof options === "object" ? options : {};
    client = new TcpMqttClient({
      clientId: String(safe.clientId || "bocchi"),
      willTopic: String(safe.willTopic || ""),
      willPayload: String(safe.willPayload || ""),
      keepalive: Number(safe.keepalive) || 30,
      onStatus: (status) => send("bocchi:online-status", { status, broker: client ? client.getBrokerLabel() : "" }),
      onMessage: (topic, payload) => send("bocchi:online-message", { topic, payload }),
    });
    client.connect();
    return { ok: true };
  });
  ipcMain.on("bocchi:online-subscribe", (_event, topic) => {
    if (client && typeof topic === "string") client.subscribe(topic);
  });
  ipcMain.on("bocchi:online-publish", (_event, message) => {
    if (!client || !message || typeof message.topic !== "string") return;
    client.publish(message.topic, String(message.payload ?? ""), Boolean(message.retain));
  });
  ipcMain.on("bocchi:online-close", () => {
    if (client) client.close();
    client = null;
  });
}

module.exports = { TcpMqttClient, registerOnlineIpc, BROKERS };
