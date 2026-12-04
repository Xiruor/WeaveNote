import { createElement } from "react";
import { describe, expect, it } from "vitest";
import {
  extractMermaidBlocks,
  mermaidSourceFromPre,
  repairMindmapSource,
} from "@/lib/studio/mermaid-source";

/**
 * 只测「识别代码块 + 取源码」这一段纯逻辑。
 *
 * mermaid 本体依赖浏览器测量，jsdom 里跑不了，所以渲染结果（SVG）不做单测，
 * 由浏览器手工验收。这里保证的是：识别不准会导致普通代码块被误渲染成图。
 */
function pre(className: string | undefined, source: string) {
  return createElement(
    "pre",
    null,
    createElement("code", className ? { className } : null, source)
  );
}

describe("mermaidSourceFromPre", () => {
  it("识别 language-mermaid 并原样返回源码", () => {
    const source = "mindmap\n  root((织念))\n    笔记\n    检索";
    expect(mermaidSourceFromPre(pre("language-mermaid", source).props.children)).toBe(
      source
    );
  });

  it("类名里有多个 token 也能识别", () => {
    const source = "graph TD\n  A-->B";
    expect(
      mermaidSourceFromPre(pre("hljs language-mermaid", source).props.children)
    ).toBe(source);
  });

  it("普通代码块返回 null（仍按代码高亮渲染）", () => {
    expect(mermaidSourceFromPre(pre("language-ts", "const a = 1").props.children)).toBe(
      null
    );
  });

  it("没有语言类名的代码块返回 null", () => {
    expect(mermaidSourceFromPre(pre(undefined, "plain").props.children)).toBe(null);
  });

  it("空源码返回 null（流式刚开始时的空围栏回退成代码块）", () => {
    expect(mermaidSourceFromPre(pre("language-mermaid", "   ").props.children)).toBe(
      null
    );
  });

  it("子节点不是元素时返回 null", () => {
    expect(mermaidSourceFromPre("not an element")).toBe(null);
    expect(mermaidSourceFromPre(null)).toBe(null);
  });
});

describe("repairMindmapSource", () => {
  it("把节点文字里的语法符号换成全角，root 语法保持原样", () => {
    const source = [
      "mindmap",
      "  root((Markdown语法))",
      "    链接与图片",
      "      [文字](url)",
      "      ![描述](url)",
      "    引用",
      "      > 引用",
    ].join("\n");

    const repaired = repairMindmapSource(source);
    expect(repaired).toContain("root((Markdown语法))");
    expect(repaired).toContain("［文字］（url）");
    expect(repaired).toContain("!［描述］（url）");
    expect(repaired).toContain("＞ 引用");
  });

  it("没有需要修复的字符时返回 null（避免无意义地重试）", () => {
    expect(
      repairMindmapSource("mindmap\n  root((测试))\n    分支一\n    分支二")
    ).toBe(null);
  });

  it("只处理 mindmap，其他图类型不擅自改写", () => {
    expect(repairMindmapSource("graph TD\n  A[开始] --> B[结束]")).toBe(null);
  });

  it("保留显式形状声明里的括号", () => {
    const repaired = repairMindmapSource(
      "mindmap\n  root((x))\n    A[带方括号的节点]\n    [裸文字](url)"
    );
    expect(repaired).toContain("A[带方括号的节点]");
    expect(repaired).toContain("［裸文字］（url）");
  });
});

describe("extractMermaidBlocks", () => {
  it("按出现顺序取出多个 mermaid 块，且不含围栏与语言标记", () => {
    const markdown = [
      "# 标题",
      "",
      "```mermaid",
      "graph TD",
      "  A-->B",
      "```",
      "",
      "中间段落",
      "",
      "```mermaid",
      "mindmap",
      "  root((x))",
      "```",
    ].join("\n");

    expect(extractMermaidBlocks(markdown)).toEqual([
      "graph TD\n  A-->B",
      "mindmap\n  root((x))",
    ]);
  });

  it("忽略普通代码块", () => {
    const markdown = ["```ts", "const a = 1", "```"].join("\n");
    expect(extractMermaidBlocks(markdown)).toEqual([]);
  });

  it("忽略没有收尾围栏的不完整块（正在输入时不该触发预渲染）", () => {
    expect(extractMermaidBlocks("```mermaid\ngraph TD")).toEqual([]);
  });

  it("忽略空块", () => {
    expect(extractMermaidBlocks("```mermaid\n\n```")).toEqual([]);
  });
});
