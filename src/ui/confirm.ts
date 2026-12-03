/**
 * 通用确认框。
 *
 * 为什么不用 window.confirm：原生弹窗样式与整张棋盘纸风格割裂，
 * 也无法在触屏上可靠地响应 Esc / 点遮罩。这里返回 Promise<boolean>，
 * 调用方 await 之后就知道用户到底选了什么。
 */

/** 打开确认框；确认返回 true，取消 / Esc / 点遮罩返回 false */
export function openConfirmDialog(message: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    document.querySelector(".confirm-overlay")?.remove();

    const overlay = document.createElement("div");
    overlay.className = "confirm-overlay";

    const card = document.createElement("div");
    card.className = "confirm-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");

    const text = document.createElement("div");
    text.className = "confirm-text";
    text.textContent = message;

    const actions = document.createElement("div");
    actions.className = "confirm-actions";

    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "action-button ghost";
    cancel.textContent = "取消";
    cancel.dataset.action = "confirm-cancel";
    cancel.dataset.uiSound = "1";

    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = "action-button primary";
    confirm.textContent = "确认";
    confirm.dataset.action = "confirm-ok";
    confirm.dataset.uiSound = "1";

    let settled = false;
    const finish = (value: boolean): void => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey);
      overlay.remove();
      resolve(value);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    };

    cancel.addEventListener("click", () => finish(false));
    confirm.addEventListener("click", () => finish(true));
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) finish(false);
    });
    document.addEventListener("keydown", onKey);

    actions.append(cancel, confirm);
    card.append(text, actions);
    overlay.append(card);
    document.body.append(overlay);
    confirm.focus();
  });
}
