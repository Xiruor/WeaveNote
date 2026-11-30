// ============================================================
// 上传文档 → 笔记：格式识别与写作模式判定
//
// 前后端共用，所以这里只放纯函数与常量，禁止 import 任何解析器
// （mammoth / unpdf 只能在服务端路由里按需加载）。
// ============================================================

/** 单文件大小上限：10 MB */
export const IMPORT_MAX_BYTES = 10 * 1024 * 1024;

export type ImportFormat = "txt" | "md" | "docx" | "pdf";

export const IMPORT_ACCEPT = ".txt,.md,.markdown,.docx,.pdf";

/** 文件名 → 解析格式；不支持返回 null */
export function importFormatOf(fileName: string): ImportFormat | null {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (ext === "txt") return "txt";
  if (ext === "md" || ext === "markdown") return "md";
  if (ext === "docx") return "docx";
  if (ext === "pdf") return "pdf";
  return null;
}

/**
 * 粗判是否 Markdown：命中任意块级 / 行内标记就认为该用源码对照模式。
 * 宁宽勿严——纯文本误判成 Markdown 只是多了渲染列，反过来会丢掉排版。
 */
const MARKDOWN_HINTS: RegExp[] = [
  /^ {0,3}#{1,6}\s+\S/m, // 标题
  /^ {0,3}(?:[-*+]|\d{1,9}[.)])\s+\S/m, // 列表
  /^ {0,3}>\s?\S/m, // 引用
  /^ {0,3}(?:```|~~~)/m, // 代码块
  /^ {0,3}\|.+\|\s*$/m, // 表格
  /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/m, // 分割线
  /\*\*[^*\n]+\*\*/, // 加粗
  /\[[^\]\n]+\]\([^)\s]+\)/, // 链接
];

export function looksLikeMarkdown(text: string): boolean {
  return MARKDOWN_HINTS.some((re) => re.test(text));
}

/** 解析结果统一清洗：换行归一、去空字符、压缩多余空行 */
export function normalizeImportedText(
  text: string,
  format: ImportFormat
): string {
  let out = text.replace(/\r\n?/g, "\n").replace(/\u0000/g, "");
  if (format === "pdf") out = reflowPdfText(out);
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * PDF 抽出来的是「视觉行」，逐行落库会让纯文本模式一行一段；
 * 但很多 PDF 又没有空行标记段落，整页拼成一段同样没法读。
 *
 * 这里用「行长」判断段落边界：满行通常顶到页面右边距、长度高度一致，
 * 段落最后一行必然更短。以当前块的行长中位数作为满行基准：
 * · 明显短于基准 → 段落收尾
 * · 略短且以句末标点结尾 → 段落收尾（兜住接近满行的末行）
 * · 行尾是逗号/顿号/冒号等 → 话没说完，继续拼
 */
function reflowPdfText(text: string): string {
  const paragraphs: string[] = [];

  for (const block of text.split(/\n{2,}/)) {
    const rawLines = block.split("\n");
    const lines = rawLines
      .map((raw) => ({ raw, text: raw.trim() }))
      .filter((line) => line.text);
    if (lines.length === 0) continue;

    const lengths = lines
      .map((line) => line.text.length)
      .sort((a, b) => a - b);
    // 行数少时取偏长的那个，避免把整块拆碎
    const full = lengths[Math.ceil((lengths.length - 1) / 2)] || 1;

    let current = "";
    for (const { raw, text: line } of lines) {
      // 首行缩进（两个空格 / 全角空格）也是中文文档常见的段落起点
      if (current && /^(?:\s{2,}|\u3000)/.test(raw)) {
        paragraphs.push(current);
        current = "";
      }
      current = current ? joinPdfLine(current, line) : line;
      const unfinished = /[，,、；;：:（(《「【—-]$/.test(line);
      const likelyEnd =
        line.length < full * 0.85 ||
        (/[。！？!?….]$/.test(line) && line.length < full * 0.95);
      if (likelyEnd && !unfinished) {
        paragraphs.push(current);
        current = "";
      }
    }
    if (current) paragraphs.push(current);
  }

  return paragraphs.join("\n\n");
}

/** 拼回同一段落里的两行：中文直接相连，英文/数字之间补一个空格 */
function joinPdfLine(acc: string, line: string): string {
  const prev = acc[acc.length - 1];
  const next = line[0];
  const cjk = /[\u3400-\u9fff]/.test(prev) || /[\u3400-\u9fff]/.test(next);
  return cjk ? `${acc}${line}` : `${acc} ${line}`;
}

/**
 * 保存后进入哪种写作模式：
 * · .md / .docx 本身就是结构化文本 → Markdown 对照模式
 * · .txt / .pdf / 粘贴内容 → 像 Markdown 才用对照，否则用「写作」纯文本模式
 */
export function pickWritingMode(
  content: string,
  format?: ImportFormat
): "markdown" | "immersive" {
  if (format === "md" || format === "docx") return "markdown";
  return looksLikeMarkdown(content) ? "markdown" : "immersive";
}
