"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useDiagramImport } from "./diagram-import-context";
import { repairMindmapSource } from "@/lib/studio/mermaid-source";
import {
  getAnyCachedDiagram,
  getCachedDiagram,
  renderDiagram,
  surfaceIsDark,
} from "@/lib/studio/mermaid-render";

// ============================================================
// Mermaid 图表块
//
// 四条硬约束（踩过就知道）：
//  1. mermaid 是整包单体、无法按图类型 tree-shake，只能动态 import；
//     首屏不出现图表时这段代码根本不会被下载。
//  2. AI 流式输出期间 markdown 是不完整的，逐 token 去 parse 会持续抛错。
//     所以这里做 400ms 防抖：源码停止变化后才解析。
//  3. 解析失败必须回退成普通代码块，不能留空白或抛给 error boundary——
//     用户手敲到一半的图、写错语法的图都应该还能看见源码。
//  4. 阅读面板是虚拟列表，块会反复卸载 / 重新挂载。渲染结果必须从缓存里
//     同步取（见 mermaid-render.ts），否则每次挂载都会改变块高，滚动时页面抖动。
//
// 主题不跟 next-themes 走：工作台用的是 `.studio-root[data-preset]` 那套变量，
// 和站点的 dark class 是两套体系。这里改为从容器自身往上找第一个不透明背景，
// 按亮度判断深浅，两种主题都能对上。
// ============================================================

/** 源码停止变化多久后才解析（流式期间不解析不完整语法） */
const PARSE_DEBOUNCE_MS = 400;

/** SSR 阶段 layout effect 会告警，降级成普通 effect */
const useIsomorphicLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

export function MermaidBlock({ source }: { source: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  // 有缓存就直接用：虚拟列表重新挂载块时首帧即是最终高度，不会推动页面
  const [svg, setSvg] = useState<string | null>(() => getAnyCachedDiagram(source));
  const [failed, setFailed] = useState(false);
  // 只有笔记宿主提供了回调时才显示「导入笔记」；工作台 / 只读预览为 null
  const importDiagram = useDiagramImport();
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const handleImport = async () => {
    if (!importDiagram || importing) return;
    setImporting(true);
    setImportError(null);
    try {
      await importDiagram(source.trim());
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "导入失败");
    } finally {
      setImporting(false);
    }
  };

  // 主题可能在缓存生成后被切换（浅色预设 ↔ 深色预设），先用正确配色版本替换，
  // 避免首帧闪一下旧主题的颜色。
  useIsomorphicLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const theme = surfaceIsDark(host) ? "dark" : "default";
    const cached = getCachedDiagram(source, theme);
    if (cached) setSvg(cached);
  }, [source]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const theme = surfaceIsDark(host) ? "dark" : "default";
    const cached = getCachedDiagram(source, theme);
    if (cached) {
      setSvg(cached);
      setFailed(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const fontFamily = getComputedStyle(host).fontFamily;
        const tryRender = async (src: string) => {
          try {
            return await renderDiagram(src, theme, fontFamily);
          } catch {
            return null;
          }
        };

        // 先按原文渲染；失败且是 mindmap 时，把节点里的语法符号换成全角再试一次
        // （模型整理 Markdown 语法时经常写出 [文字](url) 这类内容）
        let rendered = await tryRender(source);
        if (!rendered) {
          const repaired = repairMindmapSource(source);
          if (repaired) rendered = await tryRender(repaired);
        }

        if (cancelled) return;
        if (rendered) {
          setSvg(rendered);
          setFailed(false);
        } else {
          setSvg(null);
          setFailed(true);
        }
      })();
    }, PARSE_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [source]);

  // 解析中或失败都显示源码：既避免空白撑高，也让用户能直接改语法
  return (
    <div
      ref={hostRef}
      className="mermaid-host"
      data-mermaid-state={svg ? "ready" : failed ? "error" : "pending"}
    >
      {svg ? (
        <>
          <div
            className="mermaid-block"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
          {importDiagram && (
            <div className="mermaid-actions">
              {importError && (
                <span className="mermaid-import-error">{importError}</span>
              )}
              <button
                type="button"
                className="mermaid-import-btn"
                onClick={() => void handleImport()}
                disabled={importing}
              >
                {importing ? "导入中…" : "导入笔记"}
              </button>
            </div>
          )}
        </>
      ) : (
        <pre
          className="code-block my-5 rounded-lg overflow-x-auto text-sm leading-relaxed"
          style={{
            backgroundColor: "var(--studio-code-bg)",
            color: "var(--studio-code-text)",
          }}
        >
          <code className="language-mermaid">{source}</code>
        </pre>
      )}
    </div>
  );
}
