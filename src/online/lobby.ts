import "./online.css";
import type { GameState } from "../game/game";
import { RELEASES_URL, VERSION_LABEL } from "../version";
import { OnlineSession } from "./session";
import type { OnlineEvent, OnlinePlayer, OnlineRoom, OnlineSettings, OnlineStart } from "./protocol";

/** 打开大厅时拿到的句柄：main.ts 用它把会话切成对局监听 */
export interface LobbyHandle {
  session: OnlineSession;
  close: () => void;
}

interface LobbyOptions {
  onStart: (session: OnlineSession, start: OnlineStart) => void;
}

const NICKNAME_KEY = "bocchi.nickname";

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== "") node.className = className;
  if (text !== "") node.textContent = text;
  return node;
}

function openExternal(url: string): void {
  const desktop = window.bocchiDesktop;
  if (desktop?.openExternal) desktop.openExternal(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

/** 回到启动器主页（桌面端与网页端都从当前目录取 launcher.html） */
function goHome(): void {
  window.location.assign(new URL("launcher.html", window.location.href).href);
}

/** 读取残局存档：只接受回合制导出文件，且局面里还没有胜负 */
function readSaveFile(file: File): Promise<{ state: GameState; name: string }> {
  return file.text().then((text) => {
    const parsed = JSON.parse(text) as { mode?: string; state?: GameState };
    const saved = parsed.state;
    if (!saved || !Array.isArray(saved.board) || saved.board.length < 5) {
      throw new Error("文件里没有有效的对局");
    }
    if (parsed.mode !== "turn") throw new Error("只支持回合制残局");
    if (saved.winner !== null) throw new Error("这局已经分出胜负了");
    return { state: saved, name: file.name };
  });
}

function modeLabel(mode: "turn" | "instant"): string {
  return mode === "turn" ? "回合制" : "即时制";
}

function playerStateLabel(state: OnlinePlayer["state"]): string {
  if (state === "idle") return "在线";
  if (state === "in-room") return "房间中";
  return "对局中";
}

/**
 * 打开联机大厅：负责发现、建房、加入与等待，开局后把会话交给 main.ts。
 * 每次打开都新建一个会话，关闭大厅即断开连接。
 */
export function openOnlineLobby(options: LobbyOptions): LobbyHandle {
  const session = new OnlineSession();
  let players: OnlinePlayer[] = [];
  let rooms: OnlineRoom[] = [];
  let view: "lobby" | "create" | "room" = "lobby";
  let saveState: GameState | null = null;
  let saveName = "";
  let roomPassword = "";
  let closed = false;
  let noticeTimer = 0;

  const settings: OnlineSettings = {
    mode: "turn",
    boardRows: 10,
    fog: false,
    tier: 1,
    save: false,
    firstPlayer: "red",
  };

  const storedNickname = window.localStorage.getItem(NICKNAME_KEY);
  const nickname = storedNickname !== null && storedNickname.trim() !== "" ? storedNickname : "玩家" + Math.floor(Math.random() * 9000 + 1000);

  const overlay = el("div", "online-overlay");
  const panel = el("div", "online-panel");
  const head = el("header", "online-head");
  const title = el("div", "online-title", "联机大厅");
  const statusBox = el("div", "online-status");
  const statusDot = el("span", "online-dot");
  const statusText = el("span", "online-status-text", "连接中…");
  statusBox.append(statusDot, statusText);
  const closeButton = el("button", "online-close", "关闭");
  closeButton.type = "button";
  head.append(title, statusBox, closeButton);

  const body = el("div", "online-body");
  const foot = el("footer", "online-foot");
  const nicknameLabel = el("label", "online-nickname");
  const nicknameInput = el("input", "online-nickname-input");
  nicknameInput.type = "text";
  nicknameInput.maxLength = 12;
  nicknameInput.value = nickname;
  nicknameInput.spellcheck = false;
  nicknameLabel.append(el("span", "", "昵称"), nicknameInput);
  const createButton = el("button", "online-primary", "创建房间");
  createButton.type = "button";
  foot.append(nicknameLabel, createButton);
  panel.append(head, body, foot);
  const dialogLayer = el("div", "online-dialog-layer");
  panel.append(dialogLayer);
  overlay.append(panel);
  document.body.append(overlay);
  overlay.classList.add("visible");

  const showNotice = (text: string): void => {
    statusText.textContent = text;
    statusBox.classList.add("notice");
    if (noticeTimer !== 0) window.clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => {
      statusBox.classList.remove("notice");
      renderStatus();
    }, 3200);
  };

  const renderStatus = (): void => {
    if (closed) return;
    statusDot.className = "online-dot";
    if (session.getRoom() !== null) {
      statusText.textContent = session.isHost() ? "房间已建立" : "已加入房间";
      statusDot.classList.add("ok");
      return;
    }
    // MQTT 状态没有暴露 getter，用最近的 status 事件文字即可
    statusBox.classList.remove("notice");
  };

  const statusHandler = (status: "connecting" | "connected" | "reconnecting" | "closed"): void => {
    statusDot.className = "online-dot";
    if (status === "connected") {
      statusDot.classList.add("ok");
      statusText.textContent = "已连接";
    } else if (status === "connecting") {
      statusText.textContent = "连接中…";
    } else if (status === "reconnecting") {
      statusDot.classList.add("warn");
      statusText.textContent = "连接中断，正在重连…";
    } else {
      statusText.textContent = "已断开";
    }
  };

  const renderLobby = (): void => {
    view = "lobby";
    body.replaceChildren();
    const columns = el("div", "online-columns");

    const playerColumn = el("section", "online-column");
    playerColumn.append(el("h2", "online-section-title", "在线玩家"));
    const playerList = el("div", "online-list");
    if (players.length === 0) playerList.append(el("div", "online-empty", "暂无其他玩家在线"));
    for (const player of players) {
      const row = el("div", "online-row");
      const dot = el("span", "online-presence-dot");
      dot.classList.add(player.state === "idle" ? "idle" : "busy");
      const name = el("span", "online-row-name", player.name);
      const meta = el("span", "online-row-meta", playerStateLabel(player.state));
      row.append(dot, name, meta);
      playerList.append(row);
    }
    playerColumn.append(playerList);

    const roomColumn = el("section", "online-column");
    roomColumn.append(el("h2", "online-section-title", "开放房间"));
    const roomList = el("div", "online-list");
    if (rooms.length === 0) roomList.append(el("div", "online-empty", "暂无开放房间"));
    for (const room of rooms) {
      const row = el("div", "online-row room-row");
      const info = el("div", "online-room-info");
      info.append(
        el("span", "online-row-name", room.hostName),
        el(
          "span",
          "online-row-meta",
          modeLabel(room.mode) + " · " + room.boardRows + " 行" + (room.fog ? " · 迷雾" : "") + (room.save ? " · 残局" : ""),
        ),
      );
      const join = el("button", "online-secondary", room.status === "open" ? "加入" : "进行中");
      join.type = "button";
      join.disabled = room.status !== "open";
      join.addEventListener("click", () => {
        if (room.hasPassword === true) askRoomPassword(room);
        else session.joinRoom(room.id);
      });
      const watch = el("button", "online-secondary online-watch", "观战");
      watch.type = "button";
      watch.addEventListener("click", () => session.watchRoom(room.id));
      const actions = el("div", "online-room-actions");
      actions.append(watch);
      if (room.status === "open") actions.append(join);
      row.append(info, actions);
      roomList.append(row);
    }
    roomColumn.append(roomList);
    columns.append(playerColumn, roomColumn);
    body.append(columns);
    foot.hidden = false;
    createButton.hidden = false;
  };

  const renderCreate = (): void => {
    view = "create";
    body.replaceChildren();
    foot.hidden = true;
    const form = el("div", "online-form");
    form.append(el("h2", "online-form-title", "创建房间"));

    const modeRow = el("div", "online-form-row");
    modeRow.append(el("span", "online-form-label", "模式"));
    const modeGroup = el("div", "online-choice-group");
    for (const mode of ["turn", "instant"] as const) {
      const button = el("button", "online-choice", modeLabel(mode));
      button.type = "button";
      if (settings.mode === mode) button.classList.add("selected");
      button.addEventListener("click", () => {
        settings.mode = mode;
        renderCreate();
      });
      modeGroup.append(button);
    }
    modeRow.append(modeGroup);
    form.append(modeRow);

    const rowsRow = el("div", "online-form-row");
    rowsRow.append(el("span", "online-form-label", "棋盘行数"));
    const rowsValue = el("span", "online-form-value", String(settings.boardRows));
    const rowsInput = el("input", "online-range");
    rowsInput.type = "range";
    rowsInput.min = "5";
    rowsInput.max = "20";
    rowsInput.step = "1";
    rowsInput.value = String(settings.boardRows);
    rowsInput.addEventListener("input", () => {
      settings.boardRows = Number(rowsInput.value);
      rowsValue.textContent = rowsInput.value;
    });
    rowsRow.append(rowsInput, rowsValue);
    form.append(rowsRow);

    const fogRow = el("label", "online-form-row online-check-row");
    fogRow.append(el("span", "online-form-label", "战争迷雾"));
    const fogInput = el("input");
    fogInput.type = "checkbox";
    fogInput.checked = settings.fog;
    fogInput.addEventListener("change", () => {
      settings.fog = fogInput.checked;
    });
    fogRow.append(fogInput);
    form.append(fogRow);

    if (settings.mode === "turn") {
      const saveRow = el("label", "online-form-row online-check-row");
      saveRow.append(el("span", "online-form-label", "从残局开始"));
      const saveInput = el("input");
      saveInput.type = "checkbox";
      saveInput.checked = settings.save;
      saveInput.addEventListener("change", () => {
        settings.save = saveInput.checked;
        renderCreate();
      });
      saveRow.append(saveInput);
      form.append(saveRow);

      if (settings.save) {
        const fileRow = el("div", "online-form-row");
        fileRow.append(el("span", "online-form-label", "存档文件"));
        const fileInput = el("input", "online-file");
        fileInput.type = "file";
        fileInput.accept = ".json,application/json";
        fileInput.addEventListener("change", () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          void readSaveFile(file)
            .then((result) => {
              saveState = result.state;
              saveName = result.name;
              renderCreate();
            })
            .catch((error: unknown) => {
              saveState = null;
              saveName = "";
              showNotice(error instanceof Error ? error.message : "存档读取失败");
              renderCreate();
            });
        });
        fileRow.append(fileInput, el("span", "online-file-name", saveName || "未选择"));
        form.append(fileRow);

        const firstRow = el("div", "online-form-row");
        firstRow.append(el("span", "online-form-label", "先手"));
        const firstGroup = el("div", "online-choice-group");
        for (const side of ["red", "blue"] as const) {
          const button = el("button", "online-choice", side === "red" ? "红方" : "蓝方");
          button.type = "button";
          if (settings.firstPlayer === side) button.classList.add("selected");
          button.addEventListener("click", () => {
            settings.firstPlayer = side;
            renderCreate();
          });
          firstGroup.append(button);
        }
        firstRow.append(firstGroup);
        form.append(firstRow);
      }
    }

    const actions = el("div", "online-form-actions");
    const back = el("button", "online-secondary", "返回");
    back.type = "button";
    back.addEventListener("click", () => renderLobby());
    const create = el("button", "online-primary", "创建房间");
    create.type = "button";
    create.disabled = settings.save && saveState === null;
    create.addEventListener("click", () => {
      if (settings.save && saveState === null) {
        showNotice("请先选择残局存档");
        return;
      }
      session.createRoom(settings, settings.save ? saveState : null, roomPassword);
    });
    actions.append(back, create);
    form.append(actions);

    const passwordRow = el("div", "online-form-row");
    passwordRow.append(el("span", "online-form-label", "房间密码"));
    const passwordInput = el("input", "online-text-input");
    passwordInput.type = "password";
    passwordInput.maxLength = 16;
    passwordInput.placeholder = "留空则无密码";
    passwordInput.value = roomPassword;
    passwordInput.addEventListener("input", () => {
      roomPassword = passwordInput.value.trim();
    });
    passwordRow.append(passwordInput);
    form.insertBefore(passwordRow, actions);
    body.append(form);
  };

  const renderRoom = (room: OnlineRoom): void => {
    view = "room";
    body.replaceChildren();
    foot.hidden = true;
    const host = session.isHost();
    const spectator = session.isSpectator();

    const card = el("div", "online-wait");
    const heading = el("div", "online-wait-head");
    heading.append(el("h2", "online-form-title", "房间 " + room.id));
    const badge = el("span", "online-badge", room.status === "open" ? "等待加入" : room.status === "waiting" ? "准备中" : "对局中");
    heading.append(badge);
    if (room.hasPassword === true) heading.append(el("span", "online-badge locked", "密码"));
    card.append(heading);

    const summary = el("div", "online-summary");
    summary.append(
      el("span", "", modeLabel(room.mode)),
      el("span", "", room.boardRows + " 行"),
      el("span", "", room.fog ? "战争迷雾" : "无迷雾"),
      el("span", "", "观战 " + (room.spectatorCount ?? 0) + " 人"),
    );
    if (room.save) summary.append(el("span", "", "残局 · " + (room.firstPlayer === "red" ? "红方" : "蓝方") + "先手"));
    card.append(summary);

    const playerList = el("div", "online-wait-players");
    const hostRow = el("div", "online-wait-player");
    hostRow.append(el("span", "online-presence-dot idle"), el("span", "", room.hostName), el("span", "online-row-meta", "房主"));
    playerList.append(hostRow);
    const guestRow = el("div", "online-wait-player");
    if (room.guestId !== undefined) {
      guestRow.append(el("span", "online-presence-dot idle"), el("span", "", room.guestName ?? "对手"), el("span", "online-row-meta", "客人"));
      if (host) {
        const kickGuest = el("button", "online-kick", "移除");
        kickGuest.type = "button";
        kickGuest.addEventListener("click", () => session.kick(room.guestId!));
        guestRow.append(kickGuest);
      }
    } else {
      guestRow.append(el("span", "online-presence-dot pending"), el("span", "online-wait-empty", "等待对手加入…"));
    }
    playerList.append(guestRow);
    for (const watcher of host ? session.getSpectatorList() : []) {
      const row = el("div", "online-wait-player");
      row.append(el("span", "online-presence-dot idle"), el("span", "", watcher.name), el("span", "online-row-meta", "观战"));
      const kickWatcher = el("button", "online-kick", "移除");
      kickWatcher.type = "button";
      kickWatcher.addEventListener("click", () => session.kick(watcher.id));
      row.append(kickWatcher);
      playerList.append(row);
    }
    card.append(playerList);

    const actions = el("div", "online-form-actions");
    const leave = el("button", "online-secondary", "离开房间");
    leave.type = "button";
    leave.addEventListener("click", () => session.leaveRoom("离开"));
    actions.append(leave);
    if (host) {
      const start = el("button", "online-primary", "开始对局");
      start.type = "button";
      start.disabled = room.guestId === undefined || room.status === "playing";
      start.addEventListener("click", () => session.startNow());
      actions.append(start);
    } else if (spectator) {
      actions.append(el("span", "online-wait-empty", "观战中（只读）"));
    } else {
      const ready = el("button", "online-primary", "准备");
      ready.type = "button";
      ready.disabled = room.status !== "waiting";
      ready.addEventListener("click", () => {
        ready.disabled = true;
        ready.textContent = "已准备";
        session.ready();
      });
      actions.append(ready);
    }
    card.append(actions);
    body.append(card);
  };

  /** 有密码的房间：先问密码再加入 */
  const askRoomPassword = (room: OnlineRoom): void => {
    const existing = dialogLayer.querySelector(".online-dialog");
    if (existing !== null) return;
    const dialog = el("div", "online-dialog");
    dialog.append(
      el("h2", "online-dialog-title", "房间密码"),
      el("p", "online-dialog-text", "请输入「" + room.hostName + "」的房间密码"),
    );
    const input = el("input", "online-text-input");
    input.type = "password";
    input.maxLength = 16;
    dialog.append(input);
    const actions = el("div", "online-dialog-actions");
    const cancel = el("button", "online-secondary", "取消");
    cancel.type = "button";
    cancel.addEventListener("click", () => dialog.remove());
    const enter = el("button", "online-primary", "加入");
    enter.type = "button";
    const submit = (): void => {
      dialog.remove();
      session.joinRoom(room.id, input.value.trim());
    };
    enter.addEventListener("click", submit);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") submit();
    });
    actions.append(cancel, enter);
    dialog.append(actions);
    dialogLayer.append(dialog);
    input.focus();
  };

  const showVersionDialog = (peerVersion: string): void => {
    const existing = dialogLayer.querySelector(".online-dialog");
    if (existing !== null) return;
    const dialog = el("div", "online-dialog");
    dialog.append(
      el("h2", "online-dialog-title", "版本不一致"),
      el("p", "online-dialog-text", "对方版本：" + peerVersion + "，你的版本：" + VERSION_LABEL),
      el("p", "online-dialog-text", "正在打开 GitHub 下载最新版。"),
    );
    const actions = el("div", "online-dialog-actions");
    const later = el("button", "online-secondary", "稍后");
    later.type = "button";
    later.addEventListener("click", () => dialog.remove());
    const download = el("button", "online-primary", "前往下载");
    download.type = "button";
    download.addEventListener("click", () => openExternal(RELEASES_URL));
    actions.append(later, download);
    dialog.append(actions);
    dialogLayer.append(dialog);
    openExternal(RELEASES_URL);
  };

  const handleEvent = (event: OnlineEvent): void => {
    if (closed) return;
    switch (event.type) {
      case "status":
        statusHandler(event.status);
        break;
      case "notice":
        showNotice(event.text);
        break;
      case "presence":
        players = event.players.filter((player) => player.id !== session.getId());
        if (view === "lobby") renderLobby();
        break;
      case "rooms":
        rooms = event.rooms;
        if (view === "lobby") renderLobby();
        break;
      case "room":
        if (event.room === null) {
          renderLobby();
        } else {
          renderRoom(event.room);
        }
        break;
      case "start":
        closed = true;
        overlay.remove();
        options.onStart(session, event.start);
        break;
      case "version":
        showVersionDialog(event.peerVersion);
        break;
      case "left":
        showNotice(event.reason);
        break;
      default:
        break;
    }
  };

  closeButton.addEventListener("click", () => {
    if (session.getRoom() !== null) session.leaveRoom("离开");
    session.close();
    closed = true;
    overlay.remove();
    goHome();
  });

  createButton.addEventListener("click", () => renderCreate());
  nicknameInput.addEventListener("change", () => {
    const value = nicknameInput.value.trim() || "玩家";
    window.localStorage.setItem(NICKNAME_KEY, value);
    session.connect(value);
  });

  session.setListener(handleEvent);
  session.connect(nicknameInput.value.trim() || "玩家");
  renderStatus();
  renderLobby();

  return {
    session,
    close: () => {
      if (closed) return;
      closed = true;
      session.close();
      overlay.remove();
    },
  };
}
