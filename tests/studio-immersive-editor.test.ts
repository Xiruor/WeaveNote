// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImmersiveEditor } from "@/components/studio/immersive-editor";
import { DEFAULT_IMMERSIVE_PREFS } from "@/components/studio/use-immersive-prefs";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!("ResizeObserver" in globalThis)) {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function mount(value: string, onChange: (md: string) => void, plainText = false) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const element = createElement(ImmersiveEditor, {
    value,
    onChange,
    prefs: DEFAULT_IMMERSIVE_PREFS,
    plainText,
  });
  await act(async () => {
    root!.render(element);
  });
  const pm = container.querySelector(".ProseMirror") as HTMLElement;
  const editor = (pm as unknown as { editor: { commands: { insertContent: (s: string) => void } } })
    .editor;
  return { pm, editor };
}

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

describe("ImmersiveEditor 运行时", () => {
  it("把 markdown 渲染成富文本", async () => {
    const { pm } = await mount("# 标题\n\n正文 **加粗**\n\n- [ ] 待办\n", () => {});
    expect(pm).toBeTruthy();
    expect(pm.querySelector("h1")?.textContent).toBe("标题");
    expect(pm.querySelector("strong")?.textContent).toBe("加粗");
    expect(pm.querySelector('input[type="checkbox"]')).toBeTruthy();
  });

  it("编辑后回吐 markdown", async () => {
    const onChange = vi.fn();
    const { editor } = await mount("第一段\n", onChange);
    await act(async () => {
      editor.commands.insertContent("追加");
    });
    expect(onChange).toHaveBeenCalled();
    const last = onChange.mock.calls.at(-1)?.[0] as string;
    expect(last).toContain("第一段");
    expect(last).toContain("追加");
    expect(last.endsWith("\n")).toBe(true);
    expect(last.endsWith("\n\n")).toBe(false);
  });

  it("空文档显示占位符", async () => {
    const { pm } = await mount("", () => {});
    const p = pm.querySelector("p");
    expect(p?.getAttribute("data-placeholder")).toBe("开始今天的记录吧");
  });

  it("把自身回吐的内容再喂回去不会二次触发 onChange", async () => {
    const onChange = vi.fn();
    const { editor } = await mount("第一段\n", onChange);
    await act(async () => {
      editor.commands.insertContent("追加");
    });
    const emitted = onChange.mock.calls.at(-1)?.[0] as string;
    onChange.mockClear();
    await act(async () => {
      root!.render(
        createElement(ImmersiveEditor, {
          value: emitted,
          onChange,
          prefs: DEFAULT_IMMERSIVE_PREFS,
        })
      );
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("外部回写更新正文", async () => {
    const { pm } = await mount("旧内容\n", () => {});
    await act(async () => {
      root!.render(
        createElement(ImmersiveEditor, {
          value: "新内容\n",
          onChange: () => {},
          prefs: DEFAULT_IMMERSIVE_PREFS,
        })
      );
    });
    expect(pm.textContent).toContain("新内容");
    expect(pm.textContent).not.toContain("旧内容");
  });

  it("纯文本模式不识别 markdown 语法：符号与图片链接原样显示", async () => {
    const { pm } = await mount(
      "# 标题\n\n![图](https://example.com/x.png)",
      () => {},
      true
    );
    expect(pm.querySelector("h1")).toBeNull();
    expect(pm.querySelector("img")).toBeNull();
    expect(pm.textContent).toContain("# 标题");
    expect(pm.textContent).toContain("![图](https://example.com/x.png)");
  });

  it("纯文本模式编辑后回吐纯文本", async () => {
    const onChange = vi.fn();
    const { editor } = await mount("第一段\n第二段", onChange, true);
    await act(async () => {
      editor.commands.insertContent("追加");
    });
    expect(onChange).toHaveBeenCalled();
    const last = onChange.mock.calls.at(-1)?.[0] as string;
    expect(last).toContain("第一段");
    expect(last).toContain("第二段");
    expect(last).toContain("追加");
    expect(last).not.toContain("**");
  });

  it("只读（专注态）时不可输入", async () => {
    const { pm } = await mount("正文", () => {}, true);
    expect(pm.getAttribute("contenteditable")).toBe("true");
    await act(async () => {
      root!.render(
        createElement(ImmersiveEditor, {
          value: "正文",
          onChange: () => {},
          prefs: DEFAULT_IMMERSIVE_PREFS,
          plainText: true,
          readOnly: true,
        })
      );
    });
    expect(pm.getAttribute("contenteditable")).toBe("false");
  });
});
