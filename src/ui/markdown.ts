/**
 * 极简 Markdown → DOM。
 *
 * 规则书只用到很少的语法（标题、列表、引用、粗体、行内代码），
 * 这里手写一个够用的解析器就够了，不用为了渲染规则再拉一个 Markdown 库。
 * 所有文本都通过 textContent / createTextNode 写入，天然免疫 HTML 注入。
 */

/** 解析行内标记：***粗斜体***、**粗体** 与 `行内代码` */
function renderInline(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  // 用捕获组切开，奇数位置就是命中的标记片段
  // 链接也走同一轮切分；URL 加 target/rel，避免把整页导航走
  const parts = text.split(/(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g);
  for (const part of parts) {
    if (part === "") continue;
    if (part.startsWith("***") && part.endsWith("***")) {
      const strong = document.createElement("strong");
      const em = document.createElement("em");
      em.append(renderInline(part.slice(3, -3)));
      strong.append(em);
      fragment.append(strong);
      continue;
    }
    if (part.startsWith("**") && part.endsWith("**")) {
      const strong = document.createElement("strong");
      strong.append(renderInline(part.slice(2, -2)));
      fragment.append(strong);
      continue;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      const code = document.createElement("code");
      code.textContent = part.slice(1, -1);
      fragment.append(code);
      continue;
    }
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (link !== null) {
      const anchor = document.createElement("a");
      anchor.textContent = link[1];
      anchor.setAttribute("href", link[2]);
      anchor.target = "_blank";
      anchor.rel = "noreferrer";
      fragment.append(anchor);
      continue;
    }
    fragment.append(document.createTextNode(part));
  }
  return fragment;
}

/** 把一段 Markdown 解析成可以塞进 DOM 的文档片段 */
export function renderMarkdown(markdown: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  let list: HTMLElement | null = null;
  let listTag: "ul" | "ol" | null = null;

  const flushList = (): void => {
    if (list === null) return;
    fragment.append(list);
    list = null;
    listTag = null;
  };

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "") {
      flushList();
      continue;
    }
    if (line.startsWith("#")) {
      flushList();
      const level = line.startsWith("### ") ? 3 : line.startsWith("## ") ? 2 : 1;
      const heading = document.createElement("h" + level);
      heading.append(renderInline(line.slice(level + 1).trim()));
      fragment.append(heading);
      continue;
    }
    if (line.startsWith("> ")) {
      flushList();
      const quote = document.createElement("p");
      quote.className = "rules-quote";
      quote.append(renderInline(line.slice(2)));
      fragment.append(quote);
      continue;
    }
    const ordered = /^(\d+)\.\s+(.*)$/.exec(line);
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (ordered !== null || bullet !== null) {
      const tag = ordered !== null ? "ol" : "ul";
      if (list === null || listTag !== tag) {
        flushList();
        list = document.createElement(tag);
        listTag = tag;
        fragment.append(list as HTMLElement);
      }
      const item = document.createElement("li");
      item.append(renderInline(ordered !== null ? ordered[2] : bullet![1]));
      (list as HTMLElement).append(item);
      continue;
    }
    flushList();
    const paragraph = document.createElement("p");
    paragraph.append(renderInline(line));
    fragment.append(paragraph);
  }
  flushList();
  return fragment;
}
