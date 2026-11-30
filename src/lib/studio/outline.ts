// 文档工作室：从 Markdown 提取标题目录（大纲）
// Phase 0 先用正则实现，Phase 1 视需要换为从编辑器状态提取（带滚动定位）

export interface HeadingInfo {
  level: number; // 1-6
  text: string;
  line: number; // 从 0 开始的行号
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/**
 * 提取 ATX 标题。
 *
 * 必须跳过围栏代码块：很多笔记（尤其是讲 Markdown 语法本身的）会在
 * ``` 里写 `# 一级标题` 作为示例，这些不是真正的标题。不跳过的话，
 * 目录会多出幽灵条目，并让「滚动反查当前章节」的下标整体错位。
 */
export function extractHeadings(markdown: string): HeadingInfo[] {
  const headings: HeadingInfo[] = [];
  const lines = markdown.split("\n");
  let fence: { marker: string; length: number } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = FENCE_RE.exec(line);

    if (fence) {
      // 关闭围栏：同种字符、长度不短于开启、且后面没有内容
      if (
        fenceMatch &&
        fenceMatch[1][0] === fence.marker &&
        fenceMatch[1].length >= fence.length &&
        !fenceMatch[2].trim()
      ) {
        fence = null;
      }
      continue;
    }

    if (fenceMatch) {
      fence = { marker: fenceMatch[1][0], length: fenceMatch[1].length };
      continue;
    }

    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (match) {
      headings.push({
        level: match[1].length,
        text: match[2],
        line: i,
      });
    }
  }
  return headings;
}
