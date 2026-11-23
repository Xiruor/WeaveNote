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
