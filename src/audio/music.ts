import "./music.css";
import { audio } from "./engine";

/** 一首配乐：public/audio/music 下的文件名，同时作为界面显示名 */
type Track = {
  file: string;
};

const TRACKS: Track[] = [
  { file: "v0.1-(schubert-sym.9-mvt.2).mp3" },
  { file: "v0.2-(shostakovich-sym.8-mvt.2).mp3" },
  { file: "v0.3-(prokofiev-sym.7-mvt.2).mp3" },
  { file: "v0.4-(bruckner-sym.8-mvt.1).mp3" },
];

/** 显示用曲名：去掉文件扩展名 */
function trackName(file: string): string {
  return file.replace(/\.[^.]+$/, "");
}

/** 播放器只使用内联 SVG，不依赖字体里的 emoji/符号 */
type MusicIcon = "music" | "prev" | "play" | "pause" | "next" | "close" | "grip";

function musicIcon(name: MusicIcon): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "music-icon");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");

  const add = (tag: string, attrs: Record<string, string>): void => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    svg.append(node);
  };

  if (name === "music") {
    add("path", { d: "M9 18V5l12-2v13" });
    add("circle", { cx: "6", cy: "18", r: "3" });
    add("circle", { cx: "18", cy: "16", r: "3" });
  } else if (name === "play") {
    add("path", { d: "M7 4.5v15l13-7.5z", fill: "currentColor", stroke: "none" });
  } else if (name === "pause") {
    add("rect", { x: "6", y: "4", width: "4", height: "16", rx: "1", fill: "currentColor", stroke: "none" });
    add("rect", { x: "14", y: "4", width: "4", height: "16", rx: "1", fill: "currentColor", stroke: "none" });
  } else if (name === "prev") {
    add("path", { d: "M19 20 9 12l10-8z", fill: "currentColor", stroke: "none" });
    add("path", { d: "M5 19V5" });
  } else if (name === "next") {
    add("path", { d: "M5 4l10 8-10 8z", fill: "currentColor", stroke: "none" });
    add("path", { d: "M19 5v14" });
  } else if (name === "close") {
    add("path", { d: "M18 6 6 18M6 6l12 12" });
  } else {
    for (const cy of ["7", "12", "17"]) {
      add("circle", { cx: "9", cy, r: "1.3", fill: "currentColor", stroke: "none" });
      add("circle", { cx: "15", cy, r: "1.3", fill: "currentColor", stroke: "none" });
    }
  }
  return svg;
}

/** 默认音量；每次启动先按 0.3，页面会按场景覆盖 */
const DEFAULT_VOLUME = 0.3;
/** 跨页续播的会话存储键与有效时长（毫秒） */
const MUSIC_STATE_KEY = "bocchi.musicState";
const MUSIC_STATE_MAX_AGE = 30_000;

/** 格式化成 m:ss */
function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const minute = Math.floor(total / 60);
  const second = total % 60;
  return minute + ":" + String(second).padStart(2, "0");
}

/**
 * 背景音乐播放器。
 *
 * 只负责播放列表、进度与界面；音量出口统一交给 audio 引擎的 musicGain，
 * 这样配乐与环境音、音效共用一套混音。元素本身用 HTMLAudioElement 流式播放，
 * 不整段解码（三首曲子都是十几分钟）。
 */
class MusicPlayer {
  private tracks: Track[] = TRACKS.map((track) => ({ ...track }));
  /** 播放顺序（元素是 tracks 下标），可由用户拖动改变 */
  // R41：v0.4 优先，之后依次 v0.3 → v0.2 → v0.1
  private order: number[] = [3, 2, 1, 0];
  /** 当前曲目在 tracks 里的下标 */
  private index = 0;
  private volume = DEFAULT_VOLUME;
  /** 用户手动暂停后，后续手势不再自动续播 */
  private userPaused = false;
  private element: HTMLAudioElement | null = null;
  private panel: HTMLElement | null = null;
  private titleEl: HTMLElement | null = null;
  private playButton: HTMLButtonElement | null = null;
  private seekEl: HTMLInputElement | null = null;
  private timeEl: HTMLElement | null = null;
  private volumeEl: HTMLInputElement | null = null;
  private volumeValueEl: HTMLElement | null = null;
  private listEl: HTMLElement | null = null;
  private scrubbing = false;
  private dragFrom: number | null = null;
  private dragged = false;
  private fadeTimer: number | null = null;
  /** 从上一页恢复的播放位置；元素元数据就绪后再 seek */
  private pendingSeek: number | null = null;
  private restorePending = false;
  private startWhenReady = false;
  private restoredFromState = false;
  private stateTimer: number | null = null;

  /** 建元素、接引擎、搭面板；重复调用无副作用 */
  init(): void {
    if (this.element !== null) return;

    // 先读上一页留下的状态：同一首、同一位置继续播，避免换页后从头重载
    const saved = this.readState();
    if (saved !== null) {
      this.index = saved.index;
      this.volume = Math.max(0, Math.min(1, saved.volume));
    } else {
      this.index = this.order[0] ?? 0;
    }

    const element = new Audio();
    element.preload = "metadata";
    element.loop = false;
    element.volume = this.volume;
    this.element = element;
    // 接进 musicGain；AudioContext 还没建立时引擎会记住这个元素，unlock 后再接
    audio.attachMusic(element);
    audio.setMusicVolume(this.volume);

    element.addEventListener("ended", () => this.autoNext());
    element.addEventListener("play", () => this.render());
    element.addEventListener("pause", () => {
      this.render();
      this.saveState();
    });
    element.addEventListener("timeupdate", () => this.updateProgress());
    element.addEventListener("loadedmetadata", () => {
      this.applyPendingSeek();
      this.updateProgress();
    });
    element.addEventListener("durationchange", () => this.updateProgress());

    this.buildPanel();
    this.loadTrack(this.index, false);
    if (saved !== null) {
      this.pendingSeek = saved.time;
      this.restorePending = true;
      this.restoredFromState = true;
    }
    this.render();

    // 关页/切后台时保存进度；运行中每 3 秒落一次，防止进程被直接结束
    window.addEventListener("pagehide", () => this.saveState());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") this.saveState();
    });
    if (this.stateTimer === null) {
      this.stateTimer = window.setInterval(() => this.saveState(), 3000);
    }
  }

  /** 是否从上一页的状态恢复过（启动器据此把音量从对局的 30% 渐回 100%） */
  wasRestored(): boolean {
    return this.restoredFromState;
  }

  /** 把当前位置写进 sessionStorage，下一页加载时接着播 */
  saveState(): void {
    const element = this.element;
    if (element === null) return;
    try {
      window.sessionStorage.setItem(
        MUSIC_STATE_KEY,
        JSON.stringify({
          index: this.index,
          time: Number.isFinite(element.currentTime) ? element.currentTime : 0,
          volume: this.volume,
          ts: Date.now(),
        }),
      );
    } catch {
      // 隐私模式或存储写满时忽略，不影响播放
    }
  }

  private readState(): { index: number; time: number; volume: number } | null {
    try {
      const raw = window.sessionStorage.getItem(MUSIC_STATE_KEY);
      if (raw === null) return null;
      const parsed = JSON.parse(raw) as { index?: unknown; time?: unknown; volume?: unknown; ts?: unknown };
      if (typeof parsed.ts !== "number" || Date.now() - parsed.ts > MUSIC_STATE_MAX_AGE) return null;
      if (typeof parsed.index !== "number" || !Number.isInteger(parsed.index)) return null;
      if (parsed.index < 0 || parsed.index >= this.tracks.length) return null;
      return {
        index: parsed.index,
        time: typeof parsed.time === "number" && Number.isFinite(parsed.time) ? Math.max(0, parsed.time) : 0,
        volume: typeof parsed.volume === "number" && Number.isFinite(parsed.volume) ? parsed.volume : this.volume,
      };
    } catch {
      return null;
    }
  }

  /** 元数据就绪后跳到上一页的位置；若此时才收到播放请求，一并起播 */
  private applyPendingSeek(): void {
    const element = this.element;
    if (element === null || this.pendingSeek === null) return;
    const target = this.pendingSeek;
    this.pendingSeek = null;
    this.restorePending = false;
    const duration = Number.isFinite(element.duration) ? element.duration : target + 1;
    element.currentTime = Math.max(0, Math.min(Math.max(0, duration - 0.25), target));
    if (this.startWhenReady) {
      this.startWhenReady = false;
      void element.play().catch(() => {});
    }
    this.updateProgress();
  }

  /** 首次用户手势后调用；手动暂停过就不再自动播放 */
  start(): void {
    if (this.element === null) this.init();
    if (this.userPaused) return;
    const element = this.element;
    if (element === null) return;
    // 还在等上一页的位置：先记下播放意图，seek 完成后再真正起播
    if (this.restorePending) {
      this.startWhenReady = true;
      return;
    }
    if (element.src === "") {
      this.loadTrack(this.index, true);
      return;
    }
    if (element.paused) void element.play().catch(() => {});
  }

  play(): void {
    if (this.element === null) this.init();
    this.userPaused = false;
    if (this.restorePending) {
      this.startWhenReady = true;
      return;
    }
    const element = this.element;
    if (element === null) return;
    if (element.src === "") {
      this.loadTrack(this.index, true);
      return;
    }
    void element.play().catch(() => {});
    this.render();
  }

  pause(): void {
    this.userPaused = true;
    this.element?.pause();
    this.render();
  }

  /** 按列表顺序下一首：到末尾回绕到第一首；只有一首时从头重播 */
  next(): void {
    const position = this.order.indexOf(this.index);
    const next = this.order[(position + 1) % this.order.length];
    if (next === undefined) return;
    this.loadTrack(next, true);
  }

  /** 列表里的上一首（到头回绕） */
  prev(): void {
    const position = this.order.indexOf(this.index);
    const previous = this.order[(position - 1 + this.order.length) % this.order.length];
    if (previous === undefined) return;
    this.loadTrack(previous, true);
  }

  /** 拖动进度条后跳转（秒） */
  seek(seconds: number): void {
    const element = this.element;
    if (element === null || !Number.isFinite(element.duration)) return;
    element.currentTime = Math.max(0, Math.min(element.duration, seconds));
    this.updateProgress();
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    audio.setMusicVolume(this.volume);
    if (this.volumeEl !== null) this.volumeEl.value = String(Math.round(this.volume * 100));
    if (this.volumeValueEl !== null) this.volumeValueEl.textContent = Math.round(this.volume * 100) + "%";
  }

  /** 在 ms 毫秒内把音量线性推到目标值；用于进入对局时 70% → 30% */
  fadeTo(volume: number, ms = 600): void {
    if (this.fadeTimer !== null) {
      window.clearInterval(this.fadeTimer);
      this.fadeTimer = null;
    }
    const target = Math.max(0, Math.min(1, volume));
    const from = this.volume;
    const startedAt = performance.now();
    const duration = Math.max(0, ms);
    if (duration === 0 || Math.abs(target - from) < 0.001) {
      this.setVolume(target);
      return;
    }
    this.fadeTimer = window.setInterval(() => {
      const ratio = Math.min(1, (performance.now() - startedAt) / duration);
      this.setVolume(from + (target - from) * ratio);
      if (ratio >= 1) {
        if (this.fadeTimer !== null) window.clearInterval(this.fadeTimer);
        this.fadeTimer = null;
      }
    }, 30);
  }

  /** 把 order 里第 from 个位置移到第 to 个位置 */
  moveTrack(from: number, to: number): void {
    if (from === to) return;
    if (from < 0 || from >= this.order.length || to < 0 || to >= this.order.length) return;
    const moved = this.order.splice(from, 1)[0];
    if (moved === undefined) return;
    this.order.splice(to, 0, moved);
    this.render();
  }

  togglePanel(): void {
    if (this.panel === null) this.init();
    const panel = this.panel;
    if (panel === null) return;
    panel.hidden = !panel.hidden;
    if (!panel.hidden) this.render();
  }

  closePanel(): void {
    if (this.panel !== null) this.panel.hidden = true;
  }

  /** 侧栏行里的 ♪ 按钮；每次调用返回一个新节点，两套界面各放一个 */
  button(): HTMLButtonElement {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "action-button ghost music-launch";
    node.replaceChildren(musicIcon("music"));
    node.title = "音乐";
    node.setAttribute("aria-label", "音乐");
    node.dataset.action = "music";
    node.addEventListener("click", () => this.togglePanel());
    return node;
  }

  /** 刷新面板上的曲名、按钮状态、列表与进度 */
  render(): void {
    const element = this.element;
    if (this.titleEl !== null) {
      this.titleEl.textContent = trackName(this.tracks[this.index]?.file ?? "");
    }
    if (this.playButton !== null) {
      const playing = element !== null && !element.paused;
      this.playButton.replaceChildren(musicIcon(playing ? "pause" : "play"));
      this.playButton.title = playing ? "暂停" : "播放";
      this.playButton.setAttribute("aria-label", playing ? "暂停" : "播放");
    }
    if (this.volumeEl !== null) this.volumeEl.value = String(Math.round(this.volume * 100));
    if (this.volumeValueEl !== null) this.volumeValueEl.textContent = Math.round(this.volume * 100) + "%";
    this.renderList();
    this.updateProgress();
  }

  private loadTrack(index: number, autoplay: boolean): void {
    const element = this.element;
    const track = this.tracks[index];
    if (element === null || track === undefined) return;
    this.index = index;
    // 主动换歌就不再沿用上一页的播放位置
    this.pendingSeek = null;
    this.restorePending = false;
    this.startWhenReady = false;
    element.src = new URL("audio/music/" + track.file, document.baseURI).href;
    element.load();
    this.render();
    if (autoplay) this.play();
  }

  private autoNext(): void {
    // 播完按列表顺序自动下一首；这不是「手势后续播」，所以不受 userPaused 阻挡
    this.userPaused = false;
    this.next();
  }

  private updateProgress(): void {
    const element = this.element;
    if (element === null) return;
    const duration = Number.isFinite(element.duration) ? element.duration : 0;
    if (this.seekEl !== null && !this.scrubbing) {
      const ratio = duration > 0 ? element.currentTime / duration : 0;
      this.seekEl.value = String(Math.round(Math.max(0, Math.min(1, ratio)) * 1000));
    }
    if (this.timeEl !== null) {
      this.timeEl.textContent = formatTime(element.currentTime) + " / " + formatTime(duration);
    }
  }

  private buildPanel(): void {
    const panel = document.createElement("div");
    panel.className = "music-panel";
    panel.hidden = true;

    const head = document.createElement("div");
    head.className = "music-head";
    head.append(this.makeText("div", "music-title", "音乐"));

    const close = document.createElement("button");
    close.type = "button";
    close.className = "music-close";
    close.replaceChildren(musicIcon("close"));
    close.title = "关闭";
    close.setAttribute("aria-label", "关闭");
    close.addEventListener("click", () => this.closePanel());
    head.append(close);

    const now = this.makeText("div", "music-now", "未在播放");
    this.titleEl = now;

    const controls = document.createElement("div");
    controls.className = "music-controls";

    const prev = document.createElement("button");
    prev.type = "button";
    prev.className = "music-button";
    prev.replaceChildren(musicIcon("prev"));
    prev.title = "上一首";
    prev.setAttribute("aria-label", "上一首");
    prev.addEventListener("click", () => this.prev());

    const play = document.createElement("button");
    play.type = "button";
    play.className = "music-button music-play";
    play.replaceChildren(musicIcon("play"));
    play.title = "播放";
    play.setAttribute("aria-label", "播放");
    play.addEventListener("click", () => {
      if (this.element !== null && !this.element.paused) this.pause();
      else this.play();
    });
    this.playButton = play;

    const next = document.createElement("button");
    next.type = "button";
    next.className = "music-button";
    next.replaceChildren(musicIcon("next"));
    next.title = "下一首";
    next.setAttribute("aria-label", "下一首");
    next.addEventListener("click", () => this.next());

    controls.append(prev, play, next);

    const progress = document.createElement("div");
    progress.className = "music-progress";
    const seek = document.createElement("input");
    seek.type = "range";
    seek.className = "music-seek";
    seek.min = "0";
    seek.max = "1000";
    seek.step = "1";
    seek.value = "0";
    seek.addEventListener("pointerdown", () => {
      this.scrubbing = true;
    });
    const stopScrub = (): void => {
      this.scrubbing = false;
    };
    seek.addEventListener("pointerup", stopScrub);
    seek.addEventListener("pointercancel", stopScrub);
    seek.addEventListener("change", stopScrub);
    seek.addEventListener("input", () => {
      const element = this.element;
      if (element === null || !Number.isFinite(element.duration)) return;
      const ratio = Number(seek.value) / 1000;
      element.currentTime = element.duration * Math.max(0, Math.min(1, ratio));
      this.updateProgress();
    });
    this.seekEl = seek;
    const time = this.makeText("span", "music-time", "0:00 / 0:00");
    this.timeEl = time;
    progress.append(seek, time);

    const volumeRow = document.createElement("div");
    volumeRow.className = "music-volume";
    volumeRow.append(this.makeText("span", "music-volume-label", "音量"));
    const volume = document.createElement("input");
    volume.type = "range";
    volume.className = "music-volume-range";
    volume.min = "0";
    volume.max = "100";
    volume.step = "1";
    volume.value = String(Math.round(this.volume * 100));
    volume.addEventListener("input", () => this.setVolume(Number(volume.value) / 100));
    this.volumeEl = volume;
    const volumeValue = this.makeText("span", "music-volume-value", Math.round(this.volume * 100) + "%");
    this.volumeValueEl = volumeValue;
    volumeRow.append(volume, volumeValue);

    const list = document.createElement("div");
    list.className = "music-list";
    this.listEl = list;

    panel.append(head, now, controls, progress, volumeRow, list);
    document.body.append(panel);
    this.panel = panel;
  }

  private renderList(): void {
    const list = this.listEl;
    if (list === null) return;
    list.replaceChildren();
    for (let position = 0; position < this.order.length; position += 1) {
      const trackIndex = this.order[position];
      const track = this.tracks[trackIndex];
      if (track === undefined) continue;
      const row = document.createElement("div");
      row.className = "music-track";
      row.draggable = true;
      row.dataset.position = String(position);
      if (trackIndex === this.index) row.classList.add("active");

      const grip = document.createElement("span");
      grip.className = "music-grip";
      grip.append(musicIcon("grip"));
      const name = this.makeText("span", "music-name", trackName(track.file));
      row.append(grip, name);

      row.addEventListener("click", () => {
        if (this.dragged) return;
        if (trackIndex !== this.index) this.loadTrack(trackIndex, true);
      });
      row.addEventListener("dragstart", (event) => {
        this.dragFrom = position;
        row.classList.add("dragging");
        if (event.dataTransfer !== null) {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", String(position));
        }
      });
      row.addEventListener("dragover", (event) => {
        event.preventDefault();
        row.classList.add("drag-over");
      });
      row.addEventListener("dragleave", () => row.classList.remove("drag-over"));
      row.addEventListener("drop", (event) => {
        event.preventDefault();
        const raw = event.dataTransfer?.getData("text/plain") ?? "";
        const from = this.dragFrom ?? Number(raw);
        this.dragged = true;
        this.moveTrack(from, position);
        window.setTimeout(() => {
          this.dragged = false;
        }, 0);
      });
      row.addEventListener("dragend", () => {
        this.dragFrom = null;
        row.classList.remove("dragging");
        this.renderList();
      });

      list.append(row);
    }
  }

  private makeText(tag: string, className: string, text: string): HTMLElement {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }
}

type MusicHostWindow = Window & { __bocchiMusic?: MusicPlayer };

/** 壳层父页面初始化后把播放器挂到 window，iframe 内的对局直接复用同一个元素。 */
export function publishMusic(): void {
  (window as MusicHostWindow).__bocchiMusic = music;
}

/** 嵌入 iframe 时复用父页面的播放器；直接打开对局页则使用本地播放器。 */
function sharedMusic(): MusicPlayer | null {
  if (window.parent === window) return null;
  if (new URLSearchParams(window.location.search).get("embedded") !== "1") return null;
  try {
    return (window.parent as MusicHostWindow).__bocchiMusic ?? null;
  } catch {
    return null;
  }
}

/** 全局唯一的音乐播放器：两种玩法共用，切回抽签也不停 */
export const music: MusicPlayer = sharedMusic() ?? new MusicPlayer();
