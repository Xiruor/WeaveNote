/**
 * 沉浸编辑器（TipTap）与既有 Markdown 能力的兼容层。
 *
 * TipTap 的 markdown 解析器是 GFM 口径，项目预览端还额外支持脚注（remark-deflist /
 * remark-gfm 之外的扩展）、公式与内嵌 HTML。实测这些语法在 TipTap 里会被改写：
 *   - `[^1]` 脚注 → 变成链接 `[^1](注释)`（语义丢失）
 *   - `$$ ... $$` 里的 `_` / `*` 会被转义成 `\_`（公式渲染出错）
 *   - 内嵌 HTML 标签会被直接丢弃
 * 与其静默损坏用户原文，不如在进入沉浸前识别并拦住，让用户继续用对照模式。
 */

import { stripMarkdownSyntax } from "./find";

export type ImmersiveIncompatibility = "footnote" | "math" | "html";

export const IMMERSIVE_INCOMPATIBLE_LABEL: Record<ImmersiveIncompatibility, string> = {
  footnote: "脚注",
  math: "数学公式",
  html: "内嵌 HTML",
};

/**
 * 找出会让 TipTap 改写原文的语法；返回 null 表示可以安全进入沉浸。
 * 代码块 / 行内代码里的内容不参与判断（原样保留，不会触发这些语法）。
 */
export function findIncompatibleSyntax(markdown: string): ImmersiveIncompatibility | null {
  if (!markdown) return null;
  const text = markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/~~~[\s\S]*?~~~/g, "")
    .replace(/`[^`\n]*`/g, "");

  if (/\[\^[^\]]+\]/.test(text)) return "footnote";
  if (/\$\$/.test(text)) return "math";
  // 行内公式里带 _ / * 时，序列化会把它们转义，公式就坏了
  if (/\$[^$\n]*[_*][^$\n]*\$/.test(text)) return "math";
  if (/<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/i.test(text)) return "html";
  return null;
}

/**
 * 写作模式（纯文字）的正文归一化：去掉 Markdown 语法符号，并把块级语法
 * 自带的连续空行压成一个换行。
 *
 * 写作模式的编辑器不解析 Markdown（ImmersiveEditor.plainText），存储口径就是
 * 「一行一段」的纯文本。AI 即便收到纯文字指令，也常会模仿笔记里现存的
 * ## / ** 与块间空行——这里在服务端兜底转换，保证落库正文与显示口径一致。
 */
export function toPlainText(markdown: string): string {
  const out: string[] = [];
  /** 当前正在累积的列表块（连续的列表项） */
  let items: string[] = [];

  const flushList = () => {
    if (items.length === 0) return;
    if (items.length === 1) {
      // 只有一项的「列表」其实是一句话，按普通段落输出
      out.push(withPeriod(cleanLine(items[0])));
    } else {
      // 多项：还原成「1、…。」的纯文本条目，保留并列语义并补齐句末标点
      items.forEach((item, index) =>
        out.push(`${index + 1}、${withPeriod(cleanLine(item))}`)
      );
    }
    items = [];
  };

  for (const raw of markdown.replace(/\r\n/g, "\n").split("\n")) {
    if (!raw.trim()) {
      flushList(); // 空行结束列表块；段距最后统一收敛
      continue;
    }
    if (/^ {0,3}(`{3,}|~{3,})/.test(raw)) {
      flushList(); // 围栏行本身不产出文本
      continue;
    }
    const item = LIST_ITEM_RE.exec(raw);
    if (item) {
      items.push(item[1]);
      continue;
    }
    flushList();
    out.push(cleanLine(raw));
  }
  flushList();

  return out
    .map((line) => line.replace(/[ \t]+$/, ""))
    .filter((line) => line.length > 0)
    .join("\n")
    .replace(/\n+$/, "");
}

/** 列表项：- / * / + 或 1. / 1) / 1、 开头 */
const LIST_ITEM_RE = /^\s*(?:[-*+]|\d{1,9}[.)、])\s+(.+)$/;

/** 单行 Markdown → 纯文本（标题前缀、强调符号、链接、行内代码等） */
function cleanLine(line: string): string {
  return stripMarkdownSyntax(line).trim();
}

/** 补齐句末标点：正文是「一行一段」，行末没有终止标点就不成句 */
function withPeriod(text: string): string {
  if (!text) return "";
  return /[。！？!?…]$/.test(text) ? text : `${text}。`;
}

/**
 * 统一 Markdown 尾部空行。
 *
 * TipTap 每次「解析 → 序列化」都会在文末多补两个换行（多出的空段落），
 * 不归一化的话每保存一次正文就会悄悄变长。尾部空行在 Markdown 里无语义，
 * 统一成「有内容时以一个换行结尾」。
 */
export function normalizeMarkdown(markdown: string): string {
  const trimmed = markdown.replace(/\n+$/, "");
  return trimmed ? `${trimmed}\n` : "";
}
