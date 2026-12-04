import { isValidElement, type ReactNode } from "react";

/** react-markdown 给围栏代码块加的语言类名 */
const MERMAID_CLASS = "language-mermaid";

/**
 * 从 MarkdownRenderer 的 `pre` 子节点里取出 mermaid 源码。
 *
 * 为什么要单独抽出来：mermaid 本体只能在浏览器里跑（要测量 SVG 文本宽度），
 * jsdom 里无法渲染，所以「识别代码块 + 取源码」这段必须是不依赖 mermaid 的纯函数，
 * 才能被 vitest 覆盖。渲染器只负责判断返回值，MermaidBlock 只负责画图。
 *
 * @returns mermaid 源码；不是 mermaid 代码块或内容为空时返回 null（调用方回退成普通代码块）
 */
export function mermaidSourceFromPre(children: ReactNode): string | null {
  // 围栏代码块在 react-markdown 里是 <pre><code class="language-xxx">源码</code></pre>，
  // 正常情况下只有一个子节点；有多个时也只认第一个。
  const child = Array.isArray(children) ? children[0] : children;
  if (!isValidElement(child)) return null;

  const props = child.props as { className?: unknown; children?: unknown };
  const className = typeof props.className === "string" ? props.className : "";
  if (!className.split(/\s+/).includes(MERMAID_CLASS)) return null;

  const source = textOf(props.children as ReactNode);
  return source.trim() ? source : null;
}

/** 代码块的子节点理论上是纯字符串，但 react-markdown 偶尔会切成数组 */
function textOf(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return "";
}

/** 匹配 ```mermaid 围栏块，取围栏内的源码（不含语言标记与收尾反引号） */
const MERMAID_FENCE_RE = /```mermaid[^\n]*\n([\s\S]*?)\n```/g;

/**
 * mindmap 节点文字里的这些符号会被 mermaid 当成图形语法（`[` 开始新节点、
 * `(` 开始圆形节点……），模型整理「Markdown 语法」这类内容时特别容易踩到，
 * 整张图就会解析失败、退回代码块。这里换成全角字符，视觉几乎一致。
 */
const FULLWIDTH_SYNTAX: Record<string, string> = {
  "[": "［",
  "]": "］",
  "(": "（",
  ")": "）",
  "{": "｛",
  "}": "｝",
  "|": "｜",
  ">": "＞",
};

const SYNTAX_CHARS_RE = /[[\](){}|>]/g;

/**
 * mindmap 解析失败后的兜底修复：把节点文字里的语法符号换成全角。
 *
 * 只在 `mermaid.render` 已经失败时调用，因此不会影响正常源码；
 * 根节点和显式形状声明（如 `root((x))`、`A[文本]`）依赖括号，原样保留。
 *
 * @returns 修复后的源码；不是 mindmap 或没有可替换字符时返回 null
 */
export function repairMindmapSource(source: string): string | null {
  const lines = source.split("\n");
  if (lines.length < 2 || lines[0].trim() !== "mindmap") return null;

  let changed = false;
  const repaired = lines.map((line, index) => {
    if (index === 0) return line;
    const text = line.trim();
    if (!text) return line;
    // 根节点 / 显式形状：括号是语法的一部分，不能动
    if (/^root\s*[\[(]/.test(text) || /^[\w-]+\s*[\[({>]/.test(text)) return line;

    const next = line.replace(SYNTAX_CHARS_RE, (ch) => FULLWIDTH_SYNTAX[ch] ?? ch);
    if (next !== line) changed = true;
    return next;
  });

  return changed ? repaired.join("\n") : null;
}

/**
 * 从整篇 markdown 里捞出所有 mermaid 源码，供阅读面板预渲染使用
 * （虚拟列表不会提前挂载未进入视口的块，预渲染能避免滚动中块高变化）。
 *
 * 只做粗匹配：未闭合的围栏、行内反引号里的 mermaid 都会被忽略，
 * 与渲染侧的判断口径一致（渲染侧看的是 react-markdown 解析后的 language 类名）。
 */
export function extractMermaidBlocks(markdown: string): string[] {
  const sources: string[] = [];
  for (const match of markdown.matchAll(MERMAID_FENCE_RE)) {
    const source = match[1].trim();
    if (source) sources.push(source);
  }
  return sources;
}
