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
  click: "click.mp3",
  place: "place.mp3",
  fortress: "fortress.mp3",
  artillery: "artillery.mp3",
  poison: "poison.mp3",
  rail: "rail.mp3",
  endturn: "endturn.mp3",
  undo: "undo.mp3",
  bomb: "bomb.mp3",
  expand: "expand.mp3",
  fire: "fire.mp3",
  turn: "turn.mp3",
  move: "move.mp3",
  gas: "gas.mp3",
  kill: "kill.mp3",
  win: "win.mp3",
  remove: "remove.mp3",
  invalid: "invalid.mp3",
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
/** 音符盒采样：落子/建造棋子时用，播放时随机变调 */
const NOTE_FILE = "noteblock.mp3";
const NOTE_VOLUME = 0.65;
/** 暂停排队音效：换一个音符盒音色（bell），与落子音区分 */
const BELL_FILE = "bell.mp3";
const BELL_VOLUME = 0.6;

/** 启动预载：环境音 + 全部音效；配乐由 music.ts 流式播放，不进启动页 */
export const PRELOAD_AUDIO: readonly string[] = [
  "ambient/open_air.mp3",
  ...Object.values(SFX_FILE).map((file) => "sfx/" + file),
  "sfx/" + NOTE_FILE,
  "sfx/" + BELL_FILE,
];
/** 环境音音量（源本身很轻，只在背景里若有若无） */
const AMBIENT_VOLUME = 0.16;
/** 配乐音量（按需求比音效小） */
const MUSIC_VOLUME = 0.3;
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
  private fallback: { ambient: HTMLAudioElement } | null = null;
  /** 音乐播放器交来的元素；AudioContext 建好后接进 musicGain */
  private musicElement: HTMLAudioElement | null = null;
  /** createMediaElementSource 对同一元素只能调用一次，用 WeakSet 记住已接过的 */
  private musicAttached = new WeakSet<HTMLAudioElement>();
  private musicVolume = MUSIC_VOLUME;
  private visibilityBound = false;
  /** 最近一次播放各音效的时间，用来压掉同一次点击产生的重复音 */
  private lastPlayed = new Map<SoundId, number>();

  /**
   * 交给引擎一个音乐元素，由 musicGain 统一控制音量。
   * 必须在它开始播放之前调用；AudioContext 还没建立时会先记住，createContext 后补接。
   */
  attachMusic(element: HTMLAudioElement): void {
    this.musicElement = element;
    this.attachMusicElement();
  }

  /** 设置音乐总线音量（0~1）；元素已接进 WebAudio 时改母线，否则改元素自身音量 */
  setMusicVolume(volume: number): void {
    this.musicVolume = Math.max(0, Math.min(1, volume));
    if (this.musicGain !== null) this.musicGain.gain.value = this.musicVolume;
    const element = this.musicElement;
    if (element !== null && !this.musicAttached.has(element)) {
      element.volume = this.musicVolume;
    }
  }

  /** 把音乐元素接进 musicGain；没有 WebAudio 时退回元素自身音量 */
  private attachMusicElement(): void {
    const element = this.musicElement;
    if (element === null) return;
    if (this.ctx === null || this.musicGain === null) {
      if (this.fallback !== null) element.volume = this.musicVolume;
      return;
    }
    if (this.musicAttached.has(element)) return;
    try {
      const source = this.ctx.createMediaElementSource(element);
      source.connect(this.musicGain);
      element.volume = 1;
      this.musicAttached.add(element);
    } catch {
      element.volume = this.musicVolume;
    }
  }

  /** 引擎是否真的在跑（上下文存在且为 running，这时播放一定有声音） */
  isRunning(): boolean {
    return this.ctx !== null && this.ctx.state === "running";
  }

  /**
   * 在用户手势里调用：建立或恢复 AudioContext，并起播背景音乐与环境音。
   *
   * iOS / iPadOS 的 Safari 比桌面严格得多：
   * - 上下文必须在手势回调里创建并 resume，否则一直是 suspended，接进它的声音全是哑的；
   * - 即使 resume 了，也常要真的播放一个音源才算「解锁」，所以这里补一个 1 帧静音 buffer；
   * - 已经建好的 <audio> 元素也要在同一手势里再 play() 一次，否则会停在 paused。
   */
  unlock(): void {
    if (this.ctx === null && this.fallback === null) this.createContext();
    if (this.ctx !== null && this.ctx.state !== "running") {
      void this.ctx.resume().catch(() => {});
    }
    this.bindVisibility();
    this.startLoops();
    this.kickOutput();
    // 上一次播放可能被自动播放策略挡掉（元素处于暂停），这里在每次手势里补一次
    for (const player of this.loops) {
      if (player.element.paused) void player.element.play().catch(() => {});
    }
    this.preload();
  }

  /** 播一帧静音，骗过 iOS 的「必须有音源播放过」判定 */
  private kickOutput(): void {
    const ctx = this.ctx;
    if (ctx === null) return;
    try {
      const buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
    } catch {
      // 解不了就靠后面的 play() 再试
    }
  }

  /** 播放一次音效（每次新建 source，允许快速连续触发叠音） */
  play(id: SoundId): void {
    // 按钮的全局点击音和游戏内动作音可能在同一帧先后触发，
    // 同一种音效 40ms 内只播一次，避免出现明显的双响。
    const now = Date.now();
    const last = this.lastPlayed.get(id);
    if (last !== undefined && now - last < 40) return;
    this.lastPlayed.set(id, now);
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

  /**
   * 出棋音效：音符盒，每次随机半音，连续落子不会听腻。
   * 不走 play() 的 40ms 去重，否则快速连续落子会被吞掉。
   */
  playNote(): void {
    const semitones = Math.floor(Math.random() * 13) - 6;
    const rate = Math.pow(2, semitones / 12);
    const relative = "sfx/" + NOTE_FILE;
    if (this.ctx !== null && this.sfxGain !== null) {
      if (this.ctx.state !== "running") void this.ctx.resume().catch(() => {});
      void this.playBuffer(relative, NOTE_VOLUME, rate);
      return;
    }
    if (this.fallback !== null) this.playFallback(relative, NOTE_VOLUME, rate);
  }

  /** 暂停时的排队提示音：每下仍是随机音高，但音色与落子不同 */
  playPauseNote(): void {
    const semitones = Math.floor(Math.random() * 13) - 6;
    const rate = Math.pow(2, semitones / 12);
    const relative = "sfx/" + BELL_FILE;
    if (this.ctx !== null && this.sfxGain !== null) {
      if (this.ctx.state !== "running") void this.ctx.resume().catch(() => {});
      void this.playBuffer(relative, BELL_VOLUME, rate);
      return;
    }
    if (this.fallback !== null) this.playFallback(relative, BELL_VOLUME, rate);
  }

  /** 建立 AudioContext 与三条音量母线 */
  private createContext(): void {
    // 老版 Safari 只暴露 webkitAudioContext
    const webkitWindow = window as unknown as { webkitAudioContext?: typeof AudioContext };
    const Ctor = window.AudioContext ?? webkitWindow.webkitAudioContext;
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
    this.musicGain.gain.value = this.musicVolume;
    this.musicGain.connect(this.masterGain);

    this.ambientGain = ctx.createGain();
    this.ambientGain.gain.value = AMBIENT_VOLUME;
    // 音乐元素可能在 AudioContext 建立之前就交给引擎了，这里补接一次
    this.attachMusicElement();
    this.ambientGain.connect(this.masterGain);
  }

  /** 标签页回到前台时补一次 resume */
  private bindVisibility(): void {
    if (this.visibilityBound) return;
    this.visibilityBound = true;
    const revive = (): void => {
      if (this.ctx === null) return;
      void this.ctx.resume().catch(() => {});
      for (const player of this.loops) {
        if (player.element.paused) void player.element.play().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") revive();
    });
    // Safari 从后台回来 / bfcache 恢复时上下文会被挂起
    window.addEventListener("pageshow", revive);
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
    void this.load("sfx/" + NOTE_FILE);
    void this.load("sfx/" + BELL_FILE);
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
    // 配乐改由 music.ts 的播放器接管，这里只保留环境音
    this.startLoopElement("ambient/open_air.mp3", this.ambientGain, AMBIENT_VOLUME);
  }

  private startLoopElement(relative: string, target: GainNode | null, volume: number): void {
    const ctx = this.ctx;
    if (ctx === null || target === null) return;
    const element = new Audio(audioUrl(relative));
    element.loop = true;
    element.preload = "auto";
    // iOS Safari 默认内联播放要显式声明，否则可能只走全屏播放器甚至不播
    // （DOM 类型定义里 playsInline 只挂在 video 上，这里用属性写法即可）
    element.setAttribute("playsinline", "");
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
  private async playBuffer(relative: string, volume: number, rate = 1): Promise<void> {
    const buffer = await this.load(relative);
    const ctx = this.ctx;
    if (buffer === null || ctx === null || this.sfxGain === null) {
      this.playFallback(relative, volume, rate);
      return;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(this.sfxGain);
    source.start();
  }

  /** 退化通路：直接用 HTMLAudioElement 播（只在没有 WebAudio 时用） */
  private startFallback(): void {
    if (this.fallback !== null) return;



    const ambient = new Audio(audioUrl("ambient/open_air.mp3"));
    ambient.loop = true;
    ambient.volume = AMBIENT_VOLUME;
    this.fallback = { ambient };
    this.attachMusicElement();

    void ambient.play().catch(() => {});
  }

  private playFallback(relative: string, volume: number, rate = 1): void {
    const sound = new Audio(audioUrl(relative));
    sound.volume = volume;
    sound.playbackRate = rate;
    void sound.play().catch(() => {});
  }
}

/** 全局唯一的音频引擎 */
export const audio = new SoundEngine();
