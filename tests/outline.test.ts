import { describe, expect, it } from "vitest";
import { extractHeadings } from "@/lib/studio/outline";

describe("extractHeadings", () => {
  it("提取普通 ATX 标题并保留行号", () => {
    const doc = ["# 一级", "", "正文", "## 二级"].join("\n");
    expect(extractHeadings(doc)).toEqual([
      { level: 1, text: "一级", line: 0 },
      { level: 2, text: "二级", line: 3 },
    ]);
  });

  it("忽略反引号围栏代码块里的 # 示例", () => {
    const doc = [
      "# 真正的标题",
      "",
      "```md",
      "# 代码里的示例",
      "## 也不是标题",
      "```",
      "",
      "## 围栏之后",
    ].join("\n");
    expect(extractHeadings(doc).map((h) => h.text)).toEqual([
      "真正的标题",
      "围栏之后",
    ]);
  });

  it("忽略波浪线围栏，且短围栏不能关闭长围栏", () => {
    const doc = [
      "~~~",
      "# 示例一",
      "```",
      "# 示例二（仍在围栏内）",
      "~~~~",
      "",
      "## 正文标题",
    ].join("\n");
    expect(extractHeadings(doc).map((h) => h.text)).toEqual(["正文标题"]);
  });

  it("未闭合围栏一直吞到文末", () => {
    const doc = ["# 开头", "", "```", "# 后面都算代码"].join("\n");
    expect(extractHeadings(doc).map((h) => h.text)).toEqual(["开头"]);
  });
});
