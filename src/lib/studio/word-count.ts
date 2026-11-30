/**
 * 文档字数统计（沉浸模式右下角状态条用）。
 *
 * 中文按「字」计，西文按「词」计：这是中文写作平台（起点 / 番茄等）的通行口径，
 * 只按空格切词会把整段中文算成 1，只按字符算又会把英文长文算爆。
 */

/** CJK 汉字 + 假名 + 韩文音节 */
const CJK_CHAR =
  /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g;
/** 西文单词（含内部连字符 / 撇号） */
const LATIN_WORD = /[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*/g;

/** 统计一段 Markdown 的字数。Markdown 标记符号本身不计入。 */
export function countWords(markdown: string): number {
  if (!markdown) return 0;
  const cjk = markdown.match(CJK_CHAR)?.length ?? 0;
  const latin = markdown.match(LATIN_WORD)?.length ?? 0;
  return cjk + latin;
}
