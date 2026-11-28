/** 游戏里会触发的声音事件 */
export type SoundId =
  | "click"
  | "place"
  | "fortress"
  | "artillery"
  | "poison"
  | "rail"
  | "endturn"
  | "undo"
  | "bomb"
  | "expand"
  | "fire"
  | "turn"
  | "move"
  | "gas"
  | "kill"
  | "win"
  | "remove"
  | "invalid";

/** 每个事件对应的音效文件（public/audio/sfx 下） */
const SFX_FILE: Record<SoundId, string> = {
  click: "click.ogg",
  place: "place.ogg",
  fortress: "fortress.ogg",
  artillery: "artillery.ogg",
  poison: "poison.ogg",
  rail: "rail.ogg",
  endturn: "endturn.ogg",
  undo: "undo.ogg",
  bomb: "bomb.ogg",
  expand: "expand.ogg",
  fire: "fire.ogg",
  turn: "turn.ogg",
  move: "move.ogg",
  gas: "gas.ogg",
  kill: "kill.ogg",
  win: "win.ogg",
  remove: "remove.ogg",
  invalid: "invalid.ogg",
};

/** 各音效的音量（0~1），没写就用默认值 */
const SFX_VOLUME: Partial<Record<SoundId, number>> = {
  click: 0.35,
  place: 0.6,
  fortress: 0.5,
  artillery: 0.5,
  poison: 0.55,
  rail: 0.45,
  endturn: 0.45,
  undo: 0.45,
  bomb: 0.85,
  expand: 0.8,
  fire: 0.75,
  turn: 0.5,
  move: 0.5,
  gas: 0.45,
  kill: 0.55,
  win: 0.7,
  remove: 0.55,
  invalid: 0.45,
};

/** 默认音效音量 */
const DEFAULT_SFX_VOLUME = 0.6;
/** 环境音音量（源本身很轻，只在背景里若有若无） */
const AMBIENT_VOLUME = 0.16;
/** 配乐音量（按需求比音效小） */
const MUSIC_VOLUME = 0.12;
/** 音效总线增益 */
const SFX_MASTER_VOLUME = 0.9;

/** 一条循环音轨：<audio> 元素 + 它在 WebAudio 里的入口（拿不到时为 null） */
type LoopPlayer = {
  element: HTMLAudioElement;
  source: MediaElementAudioSourceNode | null;
};

/** 相对站点根目录的音频路径（Vite 的 base 是 "./"，相对解析即可） */
function audioUrl(relative: string): string {
  return new URL("audio/" + relative, document.baseURI).href;
}

/**
 * 声音引擎。
 *
 * 为什么不用 HTMLAudioElement：浏览器在自动播放策略下会把 play() 判为 rejected，
 * 旧实现用 .catch 吞掉异常，于是「看起来在播，其实一点声音都没有」。
 * 这里改用 WebAudio：在用户手势里创建/恢复 AudioContext，音频解码成 AudioBuffer
 * 后直接送进 GainNode，只要上下文状态是 running 就一定能出声。
 * 只有在完全不支持 WebAudio 时才退回 HTMLAudioElement。
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  /** 已解码好的音频（按相对路径缓存） */
  private buffers = new Map<string, AudioBuffer>();
  /** 正在解码的音频，避免同一文件并发解码多次 */
  private pending = new Map<string, Promise<AudioBuffer | null>>();
  /** 背景音乐与环境音是否已经起播 */
  private loopsStarted = false;
  /** 正在播放的两条长音轨（流式播放，不整段解码） */
  private loops: LoopPlayer[] = [];
  /** WebAudio 不可用时的退化播放器 */
  private fallback: { music: HTMLAudioElement; ambient: HTMLAudioElement } | null = null;
  private visibilityBound = false;

  /** 引擎是否真的在跑（上下文存在且为 running，这时播放一定有声音） */
  isRunning(): boolean {
    return this.ctx !== null && this.ctx.state === "running";
  }

  /** 在用户手势里调用：建立或恢复 AudioContext，并起播背景音乐与环境音 */
  unlock(): void {
    if (this.ctx === null && this.fallback === null) this.createContext();
    if (this.ctx !== null && this.ctx.state !== "running") {
      void this.ctx.resume().catch(() => {});
    }
    this.bindVisibility();
    this.startLoops();
    // 上一次播放可能被自动播放策略挡掉（元素处于暂停），这里在每次手势里补一次
    for (const player of this.loops) {
      if (player.element.paused) void player.element.play().catch(() => {});
    }
    this.preload();
  }

  /** 播放一次音效（每次新建 source，允许快速连续触发叠音） */
  play(id: SoundId): void {
    const relative = "sfx/" + SFX_FILE[id];
    const volume = SFX_VOLUME[id] ?? DEFAULT_SFX_VOLUME;
    if (this.ctx !== null && this.sfxGain !== null) {
      // 上下文可能被浏览器挂起（例如标签页切到后台），这里顺手恢复一次
      if (this.ctx.state !== "running") void this.ctx.resume().catch(() => {});
      void this.playBuffer(relative, volume);
      return;
    }
    if (this.fallback !== null) this.playFallback(relative, volume);
  }

  /** 建立 AudioContext 与三条音量母线 */
  private createContext(): void {
    const Ctor = window.AudioContext;
    if (typeof Ctor !== "function") {
      this.startFallback();
      return;
    }
    try {
      this.ctx = new Ctor();
    } catch {
      this.startFallback();
      return;
    }
    const ctx = this.ctx;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 1;
    this.masterGain.connect(ctx.destination);

    this.sfxGain = ctx.createGain();
    this.sfxGain.gain.value = SFX_MASTER_VOLUME;
    this.sfxGain.connect(this.masterGain);

    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = MUSIC_VOLUME;
    this.musicGain.connect(this.masterGain);

    this.ambientGain = ctx.createGain();
    this.ambientGain.gain.value = AMBIENT_VOLUME;
    this.ambientGain.connect(this.masterGain);
  }

  /** 标签页回到前台时补一次 resume */
  private bindVisibility(): void {
    if (this.visibilityBound) return;
    this.visibilityBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.ctx !== null) {
        void this.ctx.resume().catch(() => {});
      }
    });
  }

  /** 解码并缓存一个音频文件；失败返回 null（由调用方决定是否回退） */
  private load(relative: string): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(relative);
    if (cached) return Promise.resolve(cached);
    const running = this.pending.get(relative);
    if (running) return running;

    const task = (async (): Promise<AudioBuffer | null> => {
      const ctx = this.ctx;
      if (ctx === null) return null;
      try {
        const response = await fetch(audioUrl(relative));
        if (!response.ok) throw new Error("audio " + relative + " HTTP " + response.status);
        const bytes = await response.arrayBuffer();
        const buffer = await ctx.decodeAudioData(bytes);
        this.buffers.set(relative, buffer);
        return buffer;
      } catch {
        return null;
      } finally {
        this.pending.delete(relative);
      }
    })();

    this.pending.set(relative, task);
    return task;
  }

  /** 后台把所有音效解码进缓存，避免第一次触发时延迟 */
  private preload(): void {
    if (this.ctx === null) return;
    for (const id of Object.keys(SFX_FILE) as SoundId[]) {
      void this.load("sfx/" + SFX_FILE[id]);
    }
  }

  /**
   * 起播两条循环长音轨。
   *
   * 这里刻意不用 decodeAudioData：配乐是 8.7MB / 1000 秒，整段解码成 PCM 要占几百 MB 内存、
   * 在普通机器上要 7~8 秒才出声（弱机器上可能直接失败）。改成 <audio> 流式播放，
   * 再用 MediaElementAudioSourceNode 接进音量母线，既保留统一音量控制，又不用等解码。
   */
  private startLoops(): void {
    if (this.ctx === null || this.loopsStarted) return;
    this.loopsStarted = true;
    this.startLoopElement("music/theme.ogg", this.musicGain, MUSIC_VOLUME);
    this.startLoopElement("ambient/open_air.ogg", this.ambientGain, AMBIENT_VOLUME);
  }

  private startLoopElement(relative: string, target: GainNode | null, volume: number): void {
    const ctx = this.ctx;
    if (ctx === null || target === null) return;
    const element = new Audio(audioUrl(relative));
    element.loop = true;
    element.preload = "auto";
    const player: LoopPlayer = { element, source: null };
    try {
      // 接进 WebAudio：音量统一由母线控制，元素自身音量保持 100%
      player.source = ctx.createMediaElementSource(element);
      player.source.connect(target);
      element.volume = 1;
    } catch {
      // 浏览器不给 MediaElementSource 时，退回让元素自己按音量播放
      element.volume = volume;
    }
    this.loops.push(player);
    void element.play().catch(() => {});
  }

  /** 用 WebAudio 播放一次音效 */
  private async playBuffer(relative: string, volume: number): Promise<void> {
    const buffer = await this.load(relative);
    const ctx = this.ctx;
    if (buffer === null || ctx === null || this.sfxGain === null) {
      this.playFallback(relative, volume);
      return;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(this.sfxGain);
    source.start();
  }

  /** 退化通路：直接用 HTMLAudioElement 播（只在没有 WebAudio 时用） */
  private startFallback(): void {
    if (this.fallback !== null) return;
    const music = new Audio(audioUrl("music/theme.ogg"));
    music.loop = true;
    music.volume = MUSIC_VOLUME;
    const ambient = new Audio(audioUrl("ambient/open_air.ogg"));
    ambient.loop = true;
    ambient.volume = AMBIENT_VOLUME;
    this.fallback = { music, ambient };
    void music.play().catch(() => {});
    void ambient.play().catch(() => {});
  }

  private playFallback(relative: string, volume: number): void {
    const sound = new Audio(audioUrl(relative));
    sound.volume = volume;
    void sound.play().catch(() => {});
  }
}

/** 全局唯一的音频引擎 */
export const audio = new SoundEngine();
