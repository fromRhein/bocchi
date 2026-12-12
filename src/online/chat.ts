import type { OnlineSession } from "./session";

/** 对局内聊天窗：可收起、可拖动，对手与观战者都能用 */
export interface ChatHandle {
  addMessage(name: string, text: string, self: boolean): void;
  destroy(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== "") node.className = className;
  if (text !== "") node.textContent = text;
  return node;
}

export function mountChat(session: OnlineSession): ChatHandle {
  const root = el("section", "online-chat");
  const head = el("header", "online-chat-head");
  const title = el("span", "online-chat-title", "聊天");
  const toggle = el("button", "online-chat-toggle", "−");
  toggle.type = "button";
  toggle.setAttribute("aria-label", "收起聊天");
  head.append(title, toggle);

  const body = el("div", "online-chat-body");
  const form = el("form", "online-chat-form");
  const input = el("input", "online-chat-input");
  input.type = "text";
  input.maxLength = 200;
  input.placeholder = "说点什么…";
  input.autocomplete = "off";
  const send = el("button", "online-chat-send", "发送");
  send.type = "submit";
  form.append(input, send);

  root.append(head, body, form);
  document.body.append(root);

  // 收起 / 展开
  toggle.addEventListener("click", () => {
    const collapsed = root.classList.toggle("collapsed");
    toggle.textContent = collapsed ? "+" : "−";
    toggle.setAttribute("aria-label", collapsed ? "展开聊天" : "收起聊天");
  });

  // 拖动：按住标题栏移动，松手后保留位置
  let dragX = 0;
  let dragY = 0;
  let dragging = false;
  head.addEventListener("pointerdown", (event) => {
    if (event.target === toggle) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // 触摸时阻止浏览器把手势解释成页面滚动，否则 pointermove 会被取消
    event.preventDefault();
    const rect = root.getBoundingClientRect();
    dragX = event.clientX - rect.left;
    dragY = event.clientY - rect.top;
    dragging = true;
    head.setPointerCapture(event.pointerId);
  });
  head.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    event.preventDefault();
    const left = Math.max(6, Math.min(window.innerWidth - root.offsetWidth - 6, event.clientX - dragX));
    const top = Math.max(6, Math.min(window.innerHeight - root.offsetHeight - 6, event.clientY - dragY));
    root.style.left = left + "px";
    root.style.top = top + "px";
    root.style.right = "auto";
    root.style.bottom = "auto";
  });
  const stopDrag = (event: PointerEvent): void => {
    dragging = false;
    if (head.hasPointerCapture(event.pointerId)) head.releasePointerCapture(event.pointerId);
  };
  head.addEventListener("pointerup", stopDrag);
  head.addEventListener("pointercancel", stopDrag);
  head.addEventListener("lostpointercapture", () => {
    dragging = false;
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (text === "") return;
    session.sendChat(text);
    input.value = "";
  });

  return {
    addMessage(name, text, self) {
      const line = el("div", "online-chat-line" + (self ? " self" : ""));
      const who = el("span", "online-chat-name", name + "：");
      line.append(who, document.createTextNode(text));
      body.append(line);
      body.scrollTop = body.scrollHeight;
    },
    destroy() {
      root.remove();
    },
  };
}
