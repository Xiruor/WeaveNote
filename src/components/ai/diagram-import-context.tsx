"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * 「导入笔记」回调：把一段 mermaid 源码交给宿主，宿主负责生成 NoteProposal
 * 并打开编辑器里的内联 diff。
 *
 * 用 context 而不是 props 一层层传：MermaidBlock 藏在
 * MarkdownStudio → AiChatPanel → MessageBubble → MarkdownRenderer 之下，
 * 穿透四层只为一个按钮不值得；而且编辑器预览里的图不应该出现这个按钮，
 * 所以只有笔记宿主才提供 provider，工作台拿到的是 null。
 */
export type ImportDiagramFn = (code: string) => Promise<void>;

const DiagramImportContext = createContext<ImportDiagramFn | null>(null);

export function DiagramImportProvider({
  value,
  children,
}: {
  value: ImportDiagramFn | null;
  children: ReactNode;
}) {
  return (
    <DiagramImportContext.Provider value={value}>
      {children}
    </DiagramImportContext.Provider>
  );
}

/** 当前场景能否把图导入笔记；返回 null 表示按钮不显示 */
export function useDiagramImport() {
  return useContext(DiagramImportContext);
}
