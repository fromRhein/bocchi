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
  fortress: 0.5, // 换成石板放置音后略降，避免压过全局
  artillery: 0.5,
  poison: 0.55,
  rail: 0.45,
  endturn: 0.45, // 换回合只用一声轻石音，起提示作用即可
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
/** 环境音音量（比音效小得多：源本身 mean -37 dB，播放后约 -53 dB，只在背景里若有若无） */
const AMBIENT_VOLUME = 0.16;
/** 配乐音量（按需求比音效小） */
const MUSIC_VOLUME = 0.12;

/** 相对站点根目录的音频路径（Vite 的 base 是 "./"，相对解析即可） */
function audioUrl(relative: string): string {
  return new URL("audio/" + relative, document.baseURI).href;
}

class AudioEngine {
  /** 浏览器要求先有用户手势才能出声，解锁前所有播放都忽略 */
  private unlocked = false;
  private muted = false;
  private music: HTMLAudioElement | null = null;
  private ambient: HTMLAudioElement | null = null;

  /** 在第一次用户交互时调用：启动配乐与环境音 */
  unlock(): void {
    if (this.unlocked) return;
    this.unlocked = true;

    this.music = new Audio(audioUrl("music/theme.ogg"));
    this.music.loop = true;
    this.music.volume = MUSIC_VOLUME;
    this.music.muted = this.muted;

    // 开阔户外氛围：合成风声 + 稀疏远处鸟鸣（60 秒循环，素材在 public/audio/ambient/open_air.ogg）
    this.ambient = new Audio(audioUrl("ambient/open_air.ogg"));
    this.ambient.loop = true;
    this.ambient.volume = AMBIENT_VOLUME;
    this.ambient.muted = this.muted;

    // 静音状态进入游戏时不要起播，避免"闪一下声音"
    if (!this.muted) {
      this.music.play().catch(() => {});
      this.ambient.play().catch(() => {});
    }
  }

  /** 播放一次音效（每次新建 Audio，允许快速连续触发叠音） */
  play(id: SoundId): void {
    if (!this.unlocked || this.muted) return;
    const sound = new Audio(audioUrl("sfx/" + SFX_FILE[id]));
    sound.volume = SFX_VOLUME[id] ?? DEFAULT_SFX_VOLUME;
    sound.play().catch(() => {});
  }

  /** 静音开关：同时停掉配乐与环境音 */
  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMute();
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** 静音时暂停长音轨，取消静音时恢复（省电且彻底无声） */
  private applyMute(): void {
    const tracks = [this.music, this.ambient];
    for (const track of tracks) {
      if (!track) continue;
      track.muted = this.muted;
      if (this.muted) {
        track.pause();
      } else if (this.unlocked) {
        track.play().catch(() => {});
      }
    }
  }
}

/** 全局唯一的音频引擎 */
export const audio = new AudioEngine();
