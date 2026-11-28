import "./style.css";

// 应用入口：当前仅验证工程骨架可用。
// 棋盘、棋子、回合等游戏逻辑将在第一轮规则确定后按规则实现。
const app = document.querySelector<HTMLDivElement>("#app");
if (!app) {
  throw new Error("找不到挂载点 #app");
}

app.innerHTML = `
  <main class="placeholder">
    <h1>Bocchi</h1>
    <p>工程骨架已就绪，等待第一轮规则。</p>
  </main>
`;
