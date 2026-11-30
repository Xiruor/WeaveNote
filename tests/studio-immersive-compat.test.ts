import { describe, expect, it } from "vitest";
import {
  findIncompatibleSyntax,
  normalizeMarkdown,
  toPlainText,
} from "@/lib/studio/immersive-compat";

describe("findIncompatibleSyntax", () => {
  it("普通 GFM 笔记可以进沉浸", () => {
    expect(findIncompatibleSyntax("# 标题\n\n- [ ] 待办\n\n| a | b |\n| - | - |\n")).toBeNull();
    expect(findIncompatibleSyntax("行内 `$5` 与 `[^1]` 都在代码里\n")).toBeNull();
    expect(findIncompatibleSyntax("```md\n$$\n[^1]\n<div></div>\n```\n")).toBeNull();
  });

  it("识别脚注", () => {
    expect(findIncompatibleSyntax("正文[^1]\n\n[^1]: 注释\n")).toBe("footnote");
  });

  it("识别公式", () => {
    expect(findIncompatibleSyntax("$$\n\\int_0^1 x dx\n$$\n")).toBe("math");
    expect(findIncompatibleSyntax("行内 $E=mc^2$ 没问题，但 $x_1$ 不行\n")).toBe("math");
  });

  it("识别内嵌 HTML", () => {
    expect(findIncompatibleSyntax('<div align="center">居中</div>\n')).toBe("html");
    expect(findIncompatibleSyntax("第一行<br>第二行\n")).toBe("html");
  });

  it("不误伤自动链接与小于号", () => {
    expect(findIncompatibleSyntax("见 <https://example.com> 和 <a@b.com>\n")).toBeNull();
    expect(findIncompatibleSyntax("1 < 2 且 3 > 2\n")).toBeNull();
  });
});

describe("toPlainText", () => {
  it("把列表块还原成编号条目并补齐句末标点", () => {
    expect(toPlainText("- 能举出反例\n- 能独立复现\n")).toBe(
      "1、能举出反例。\n2、能独立复现。"
    );
  });

  it("已有标点的列表项不重复加句号", () => {
    expect(toPlainText("- 第一点。\n- 第二点？\n")).toBe("1、第一点。\n2、第二点？");
  });

  it("普通段落与小标题保持原样，不擅自加标点", () => {
    expect(toPlainText("## 小标题\n\n这是一段完整的话。\n")).toBe(
      "小标题\n这是一段完整的话。"
    );
  });

  it("空行与尾随换行收敛成一行一段", () => {
    expect(toPlainText("第一段。\n\n\n第二段。\n\n")).toBe("第一段。\n第二段。");
  });
});

describe("normalizeMarkdown", () => {
  it("把尾随空行收敛成一个换行", () => {
    expect(normalizeMarkdown("正文\n\n\n")).toBe("正文\n");
    expect(normalizeMarkdown("正文")).toBe("正文\n");
  });

  it("空文档仍然是空字符串", () => {
    expect(normalizeMarkdown("")).toBe("");
    expect(normalizeMarkdown("\n\n")).toBe("");
  });

  it("幂等", () => {
    const once = normalizeMarkdown("正文\n\n");
    expect(normalizeMarkdown(once)).toBe(once);
  });
});
