import { describe, expect, it } from "vitest";
import { countWords } from "@/lib/studio/word-count";

describe("countWords", () => {
  it("空文档为 0", () => {
    expect(countWords("")).toBe(0);
  });

  it("中文按字计数，忽略 Markdown 标记", () => {
    expect(countWords("# 夏天\n\n今天**很热**。")).toBe(6);
  });

  it("英文按词计数", () => {
    expect(countWords("Hello world, it's a nice day.")).toBe(6);
  });

  it("中英混排分别累计", () => {
    expect(countWords("今天写 TypeScript 和 React")).toBe(4 + 2);
  });

  it("代码块与列表中的内容也计入", () => {
    expect(countWords("- item one\n- item two\n\n```ts\nconst a = 1;\n```")).toBe(8);
  });

  it("纯符号不计入", () => {
    expect(countWords("---\n\n> *[]()*")).toBe(0);
  });
});
