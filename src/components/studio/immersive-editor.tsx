"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import type { JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { TableKit } from "@tiptap/extension-table";
import { ListKit } from "@tiptap/extension-list";
import { Image } from "@tiptap/extension-image";
import { Placeholder } from "@tiptap/extensions";
import { normalizeMarkdown } from "@/lib/studio/immersive-compat";
import type { ImmersivePrefs } from "./use-immersive-prefs";

/**
 * 沉浸创作编辑器（TipTap / ProseMirror）。
 *
 * 为什么是 TipTap：项目其余部分都在 React 里，编辑器需要跟着主题 CSS 变量走、
 * 复用右侧 AI 面板与自动保存链路，TipTap 以 React 组件形式提供受控编辑区，
 * 并且 `@tiptap/markdown` 能直接 markdown 进 / markdown 出，不需要为它改造
 * 存储格式与内联 diff。散文体笔记的文档规模（几万字）整篇渲染也没有性能压力。
 *
 * 数据流：外部 value（markdown）→ 编辑器；编辑器 onUpdate → getMarkdown() → onChange。
 * 两侧都用「最后一次序列化结果」做相等守卫，避免 setContent ↔ onUpdate 互相触发。
 * 侧写：TipTap 序列化时会把 Markdown 规范化（列表符号、转义等），这是预期行为。
 */

export interface ImmersiveEditorProps {
  value: string;
  onChange: (markdown: string) => void;
  prefs: ImmersivePrefs;
  readOnly?: boolean;
  /**
   * 纯文本模式：不解析任何 markdown 语法。
   * `#` 标题、`**加粗**`、`![alt](url)` 等都按普通文字原样显示，
   * 图片不会渲染成图片。存储仍是原来的文本（按行对应段落）。
   */
  plainText?: boolean;
}

/** 超过这个长度不进入沉浸整篇渲染（对照/阅读模式是虚拟列表，不受影响） */
export const IMMERSIVE_MAX_CHARS = 80000;

/**
 * 扩展集合：useEditor 每帧用引用相等比较 options，所以要在组件内 useMemo 固化；
 * 同时不能提到模块级共享——扩展实例会和 editor 绑定，跨编辑器复用会串状态。
 */
function buildExtensions() {
  return [
    // 列表交给 ListKit（含任务清单），所以 StarterKit 里同名的要关掉，
    // 否则同一 schema 节点被注册两次会直接报错
    StarterKit.configure({
      bulletList: false,
      orderedList: false,
      listItem: false,
      listKeymap: false,
      link: { openOnClick: false },
    }),
    ListKit,
    TableKit,
    Image,
    Placeholder.configure({ placeholder: "开始今天的记录吧" }),
    Markdown.configure({ indentation: { style: "space", size: 2 } }),
  ];
}

/**
 * 纯文本模式的扩展集合：只留段落 + 文本 + 撤销栈。
 * 不注册 Markdown 扩展，所以输入 `#` / `![alt](url)` 不会被识别成语法，
 * 也不会被序列化器改写。
 */
function buildPlainExtensions() {
  return [
    StarterKit.configure({
      blockquote: false,
      bold: false,
      bulletList: false,
      code: false,
      codeBlock: false,
      hardBreak: false,
      heading: false,
      horizontalRule: false,
      italic: false,
      link: false,
      listItem: false,
      listKeymap: false,
      orderedList: false,
      strike: false,
      underline: false,
    }),
    Placeholder.configure({ placeholder: "开始今天的记录吧" }),
  ];
}

/** 纯文本 → TipTap 文档：一行一个段落，空行保留为空段落 */
function textToDoc(text: string): JSONContent {
  return {
    type: "doc",
    content: text.split("\n").map((line) =>
      line
        ? { type: "paragraph", content: [{ type: "text", text: line }] }
        : { type: "paragraph" }
    ),
  };
}

/** TipTap 文档 → 纯文本：段落之间用换行连接，末尾空段落不写回 */
function docToText(doc: JSONContent): string {
  const lines = (doc.content ?? []).map((node) =>
    (node.content ?? [])
      .map((child) => (typeof child.text === "string" ? child.text : ""))
      .join("")
  );
  while (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}

const EDITOR_PROPS = {
  attributes: {
    class: "studio-immersive-prose",
    spellcheck: "false",
  },
};

export function ImmersiveEditor({
  value,
  onChange,
  prefs,
  readOnly = false,
  plainText = false,
}: ImmersiveEditorProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  // 编辑器只在挂载时吃一次 value；之后由下面的同步 effect 处理外部回写，
  // 这样打字时 options 不变，useEditor 不会每帧 setOptions
  const [initialContent] = useState(() => (plainText ? value : normalizeMarkdown(value)));

  /** 最后一次「编辑器产出或确认过」的正文，用作双向同步的相等守卫 */
  const lastMarkdownRef = useRef(initialContent);
  const typewriterRef = useRef(prefs.typewriter);
  useEffect(() => {
    typewriterRef.current = prefs.typewriter;
  }, [prefs.typewriter]);

  /** 打字机滚动：把光标压在视口上三分之一处，视线不用追着字走 */
  const keepCaretInMiddle = useCallback((editor: Editor) => {
    if (!typewriterRef.current) return;
    const scroller = scrollRef.current;
    // 中文输入法组合期间光标位置不稳定，强行滚动会打断候选框定位
    if (!scroller || editor.view.composing) return;
    const { from } = editor.state.selection;
    let coords: { top: number; bottom: number };
    try {
      coords = editor.view.coordsAtPos(from);
    } catch {
      return;
    }
    const rect = scroller.getBoundingClientRect();
    const anchor = rect.top + rect.height * 0.4;
    const delta = coords.bottom - anchor;
    // 死区：光标本来就在舒适区时不动，避免每敲一个字都滚动
    if (Math.abs(delta) < rect.height * 0.15) return;
    scroller.scrollTop += delta;
  }, []);

  const extensions = useMemo(
    () => (plainText ? buildPlainExtensions() : buildExtensions()),
    [plainText]
  );

  const editor = useEditor({
    extensions,
    content: plainText ? textToDoc(initialContent) : initialContent,
    contentType: plainText ? "json" : "markdown",
    editable: !readOnly,
    // Next.js 服务端渲染阶段没有 DOM，交给客户端首帧再创建
    immediatelyRender: false,
    // 空笔记直接落笔；已有内容不抢焦点，避免刚切过来就跳到底部
    autofocus: initialContent.trim().length === 0 ? "end" : false,
    editorProps: EDITOR_PROPS,
    onUpdate: ({ editor: instance }) => {
      const text = plainText
        ? docToText(instance.getJSON())
        : normalizeMarkdown(instance.getMarkdown());
      if (text === lastMarkdownRef.current) return;
      lastMarkdownRef.current = text;
      onChangeRef.current(text);
      keepCaretInMiddle(instance);
    },
    onSelectionUpdate: ({ editor: instance }) => {
      keepCaretInMiddle(instance);
    },
  });

  // 专注模式会在挂载后切换：editable 只认创建时那次 options，
  // 之后变化必须显式 setEditable，否则编辑器仍可输入
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  // 外部正文回写（应用 AI 提案 / 撤销）：只在内容确实变了时重建文档
  useEffect(() => {
    if (!editor) return;
    const next = plainText ? value : normalizeMarkdown(value);
    if (next === lastMarkdownRef.current) return;
    lastMarkdownRef.current = next;
    if (plainText) {
      editor.commands.setContent(textToDoc(next), { contentType: "json", emitUpdate: false });
    } else {
      editor.commands.setContent(next, { contentType: "markdown", emitUpdate: false });
    }
  }, [editor, value, plainText]);

  // 只读态切换（预览 / 编辑）
  useEffect(() => {
    editor?.setEditable(!readOnly);
  }, [editor, readOnly]);

  const style = {
    "--ie-font-size": `${prefs.fontSize}px`,
    "--ie-line-height": String(prefs.lineHeight),
    "--ie-measure": `${prefs.measure}rem`,
  } as CSSProperties;

  return (
    <div
      ref={scrollRef}
      className="studio-immersive studio-scroll h-full overflow-y-auto"
      data-ie-font={prefs.font}
      style={style}
    >
      <div className="studio-immersive-inner">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
