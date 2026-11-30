"use client";

import {
  forwardRef,
  useCallback,
  useDeferredValue,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type UIEvent as ReactUIEvent,
} from "react";
import {
  Bookmark,
  CaretDown,
  CaretUp,
  ChatCircleText,
  MagnifyingGlass,
  X,
} from "@phosphor-icons/react";
import { Virtuoso, type ListRange, type VirtuosoHandle } from "react-virtuoso";
import { MarkdownRenderer } from "@/components/ai/markdown-renderer";
import { InlineDiff, type InlineDiffProps } from "@/components/notes/inline-diff";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ImmersiveEditor } from "./immersive-editor";
import type { ImmersivePrefs } from "./use-immersive-prefs";
import { blockIndexForLine, splitMarkdownBlocks } from "@/lib/studio/markdown-blocks";
import { extractMermaidBlocks } from "@/lib/studio/mermaid-source";
import { preloadDiagrams, surfaceIsDark } from "@/lib/studio/mermaid-render";
import { clearHighlights, countMatches, highlightMatches, stripMarkdownSyntax } from "@/lib/studio/find";
import type { HeadingInfo } from "@/lib/studio/outline";

/**
 * 滚轮静默窗。
 *
 * Chrome 的平滑滚动在滚轮事件停止后还会继续派发 300ms 左右的 scroll 事件；
 * 原先只留 180ms，尾巴上的 scroll 会被当成「非滚轮」而触发左右联动——
 * 表现就是「只滚编辑区，阅读区也跟着动」。放宽到 600ms 后，一次滚轮手势
 * （含惯性）全程都被识别为本人操作，两侧互不干扰。
 */
const WHEEL_SUPPRESS_MS = 600;

export interface EditorPaneHandle {
  /** 滚动到指定标题文字处（阅读面板） */
  scrollToHeading: (text: string) => void;
}

/**
 * 写作模式：
 *   markdown  = 左右对照（左 Virtuoso 渲染 / 右 textarea 源码）
 *   immersive = 全所见即所得（TipTap）
 */
export type WritingMode = "markdown" | "immersive";

interface EditorPaneProps {
  value: string;
  writingMode: WritingMode;
  /** 专注模式 = 自动只读；默认模式下可编辑 */
  focusMode: boolean;
  onChange: (markdown: string) => void;
  onSelectionAction: (text: string) => void;
  /** 宿主只读：笔记本身不可编辑（分享 / 归档态），与 focusMode 一起决定是否挂载 textarea */
  readOnly?: boolean;
  selectionActionEnabled?: boolean;
  /** 沉浸模式的排版偏好（字体 / 字号 / 行高 / 栏宽 / 打字机） */
  immersivePrefs: ImmersivePrefs;
  /** 文档标题目录（用于「目录项 → 块」的定位，以及滚动时反查当前章节） */
  headings?: HeadingInfo[];
  /** 阅读面板滚动时，当前章节在 headings 中的下标（无则 null） */
  onActiveHeadingIndexChange?: (index: number | null) => void;
  /**
   * 阅读 / 编辑位置的本地记忆 key（按笔记区分）。
   * 传入后：离开笔记时记住当前滚动位置，下次打开自动恢复。
   */
  scrollMemoryKey?: string;
  /**
   * AI 提案内联对照：存在时右栏源码区替换为 diff 视图，
   * 左栏正文渲染「已处置改动」后的草稿（draftContent）。
   */
  diff?: InlineDiffProps & { draftContent: string };
}

interface SelectionState {
  text: string;
  x: number;
  y: number;
}

/** 阅读面板上下留白：虚拟列表要测量项高，间距不能靠滚动容器 padding */
const READ_PANE_COMPONENTS = {
  Header: () => <div className="h-8" />,
  Footer: () => <div className="h-8" />,
};

/**
 * 量出 textarea 内「第 charIndex 个字符所在行」的纵向排版高度（px）。
 *
 * 源码行号 ≠ 视觉行号：窄栏里长行会自动换行，把行号乘以行高得到的位置
 * 会和实际渲染相差好几行，标题跳转因此会跳偏。这里用一个同宽同字体的
 * 隐藏镜像复制 CSS 排版，让浏览器自己算出换行后的真实高度。
 */
function measureWrappedOffset(textarea: HTMLTextAreaElement, charIndex: number): number {
  const style = window.getComputedStyle(textarea);
  const mirror = document.createElement("div");
  mirror.style.cssText = [
    "position:absolute",
    "top:0",
    "left:-9999px",
    "visibility:hidden",
    `width:${textarea.clientWidth}px`,
    "box-sizing:border-box",
    "margin:0",
    "border:0",
    `padding:${style.padding}`,
    `font-family:${style.fontFamily}`,
    `font-size:${style.fontSize}`,
    `font-style:${style.fontStyle}`,
    `font-weight:${style.fontWeight}`,
    `line-height:${style.lineHeight}`,
    `letter-spacing:${style.letterSpacing}`,
    `tab-size:${style.tabSize}`,
    `white-space:${style.whiteSpace}`,
    `overflow-wrap:${style.overflowWrap}`,
    `word-break:${style.wordBreak}`,
  ].join(";");
  mirror.textContent = textarea.value.slice(0, Math.max(0, charIndex));
  const marker = document.createElement("span");
  marker.textContent = "\u200b";
  mirror.appendChild(marker);
  document.body.appendChild(mirror);
  const offset =
    marker.getBoundingClientRect().top -
    mirror.getBoundingClientRect().top -
    (Number.parseFloat(style.paddingTop) || 0);
  mirror.remove();
  return Math.max(0, offset);
}

export const EditorPane = forwardRef<EditorPaneHandle, EditorPaneProps>(
  function EditorPane(
    {
      value,
      onChange,
      onSelectionAction,
      readOnly = false,
      selectionActionEnabled = true,
      immersivePrefs,
      writingMode,
      focusMode,
      headings = [],
      onActiveHeadingIndexChange,
      scrollMemoryKey,
      diff,
    },
    ref
  ) {
    const readRef = useRef<HTMLDivElement>(null);
    const editRef = useRef<HTMLTextAreaElement>(null);
    const virtuosoRef = useRef<VirtuosoHandle>(null);
    /** 外层容器：用于恢复 / 记录阅读与写作模式的滚动位置 */
    const scrollRootRef = useRef<HTMLDivElement>(null);
    /** 已恢复过位置的 key（`笔记id:模式`），保证每种模式只恢复一次 */
    const scrollRestoredTokenRef = useRef<string | null>(null);
    /** 恢复窗口内用户主动滚动过 → 放弃后续的补偿滚动，不跟用户抢 */
    const scrollUserInteractedRef = useRef(false);
    /** 位置恢复完成前不落盘，避免把初始的 0 覆盖掉上次保存的位置 */
    const scrollSaveArmedRef = useRef(false);
    /** 用户最后滚动的是哪一侧：阅读 / 源码 / 写作页，恢复时只还原这一侧 */
    const lastScrollPaneRef = useRef<"read" | "edit" | "immersive" | null>(null);
    /**
     * 程序化滚动后的静默窗口。
     *
     * 早先这里是一个 boolean，只维持一帧就复位。问题在于：给 textarea 赋
     * scrollTop 产生的 scroll 事件是**异步派发**的，Virtuoso 按需测量块高后
     * 也会再修正滚动位置；这些事件经常在锁复位之后才到，于是两侧互相拉扯，
     * 表现就是滚动时一闪一闪的抽搐。
     *
     * 现在改成时间窗 + 只处理 `isTrusted` 的事件：脚本设置的 scrollTop 和
     * 虚拟列表自己的位置修正都不是用户意图，直接忽略。
     */
    const suppressScrollSyncUntilRef = useRef(0);
    const editSyncRafRef = useRef<number | null>(null);
    /** Virtuoso 内部的滚动容器；编辑 → 阅读连续同步时直接设置它的 scrollTop */
    const readScrollerRef = useRef<HTMLElement | null>(null);
    // 稳定回调：内联箭头每次渲染都会换引用，Virtuoso 会反复 attach/detach
    const setReadScroller = useCallback((ref: HTMLElement | Window | null) => {
      readScrollerRef.current = ref instanceof HTMLElement ? ref : null;
    }, []);
    const [selection, setSelection] = useState<SelectionState | null>(null);
    /** 编辑模式下收起左侧原文预览：源码独占整行、居中显示 */
    const [previewHidden, setPreviewHidden] = useState(false);
    const activeSelectionRef = useRef<{ range: Range; text: string } | null>(null);
    const onSelectionActionRef = useRef(onSelectionAction);
    useEffect(() => {
      onSelectionActionRef.current = onSelectionAction;
    });

    /* ── 切块 ──────────────────────────────────────────────────────
     * 整篇 Markdown 交给一个 MarkdownRenderer 时，3000 块的文档要 2.4s、
     * 22501 个 DOM 节点，而且对照模式下每敲一个字符就要重跑一遍。
     * 切成块之后：只渲染视口附近的块，且每个块的 source 独立，
     * MarkdownRenderer 的 memo 能命中——改一个字符只重解析被改的那一块。
     *
     * useDeferredValue 让「打字」保持高优先级：输入框立即更新，切块与预览
     * 渲染退到低优先级，不在按键的关键路径上。
     */
    const deferredValue = useDeferredValue(value);
    const previewSource = diff ? diff.draftContent : deferredValue;
    // 沉浸模式走 TipTap 整篇渲染，不需要切块；跳过切块省掉每次按键的解析开销
    const blocks = useMemo(
      () => (writingMode === "immersive" ? [] : splitMarkdownBlocks(previewSource)),
      [previewSource, writingMode]
    );

    /**
     * mermaid 预渲染：阅读面板是虚拟列表，不会提前挂载未进入视口的块。
     * 如果等块挂载后才解析，块高会从「代码块高度」变成「图形高度」，
     * 虚拟列表随之重算位置——表现就是上下翻动时页面抖动。
     * 内容静止 400ms 后先把整篇的图渲染进缓存，滚到哪里都是首帧定高。
     * 上限 30 张，避免超大笔记在后台吃掉主线程。
     */
    const mermaidSources = useMemo(
      () => (writingMode === "immersive" ? [] : extractMermaidBlocks(previewSource)),
      [previewSource, writingMode]
    );
    useEffect(() => {
      if (mermaidSources.length === 0) return;
      const timer = window.setTimeout(() => {
        const host = readRef.current;
        if (!host) return;
        void preloadDiagrams(
          mermaidSources.slice(0, 30),
          surfaceIsDark(host) ? "dark" : "default",
          getComputedStyle(host).fontFamily
        );
      }, 400);
      return () => window.clearTimeout(timer);
    }, [mermaidSources]);

    /**
     * 源码总行数。
     * 编辑区是等行高的 textarea，按「源码行号比例」同步比按「块序号比例」准得多：
     * 块高度差异极大（标题 40px、代码块 800px），块序号比例会系统性偏移。
     */
    const totalSourceLines = useMemo(
      () => Math.max(1, value.split("\n").length),
      [value]
    );

    /* ── 阅读 / 编辑位置记忆 ──────────────────────────────────────
     * 按笔记 + 写作模式区分存储：Markdown 模式记「阅读面板顶部块序号 + 源码
     * 面板 scrollTop」，写作模式记整页滚动容器的 scrollTop。
     *
     * 两个容易踩的点：
     *  1. 写作模式是挂载后才从本地偏好切过去的，所以「恢复」必须按模式各做一次，
     *     不能因为 Markdown 模式恢复过就跳过写作模式。
     *  2. 滚动容器随模式切换而更换 DOM 节点，监听必须在模式变化时重新绑定，
     *     否则新容器的滚动永远存不下来。
     */
    const scrollStorageKey = scrollMemoryKey
      ? `studio-scroll:v1:${scrollMemoryKey}`
      : null;

    // 换笔记 / 换写作模式时先关掉落盘，等位置恢复完再打开
    useEffect(() => {
      scrollSaveArmedRef.current = false;
      lastScrollPaneRef.current = null;
    }, [scrollStorageKey, writingMode]);

    /** 记录当前模式下的滚动位置（传入挂载时抓到的元素，避免卸载时 ref 已指向新 DOM） */
    const saveScroll = useCallback(
      (
        key: string,
        els: {
          read: HTMLElement | null;
          readScroller: HTMLElement | null;
          edit: HTMLTextAreaElement | null;
          immersive: HTMLElement | null;
        },
        pane: "read" | "edit" | "immersive" | null
      ) => {
        const data: {
          readIndex?: number;
          readTop?: number;
          editTop?: number;
          immersiveTop?: number;
          pane?: "read" | "edit" | "immersive";
        } = {};
        // 已经从 DOM 上移除的节点 scrollTop 会被浏览器归零：
        // 卸载清理晚于节点移除时（被动 effect），读到 0 会把上次位置冲掉。
        // 因此只记录仍然挂在文档里的节点。
        if (els.read?.isConnected) {
          const viewportTop = els.read.getBoundingClientRect().top;
          for (const node of els.read.querySelectorAll<HTMLElement>("[data-block-index]")) {
            if (node.getBoundingClientRect().bottom > viewportTop) {
              data.readIndex = Number(node.dataset.blockIndex);
              break;
            }
          }
        }
        // 块粒度可能很粗（一整篇只有一块），还要存原始 scrollTop 才能还原到块内位置。
        // Virtuoso 的 scrollerRef 有时比这里的 effect 晚一拍才赋值，所以再按 DOM 兜底查一次
        const readScroller =
          els.readScroller ??
          els.read?.querySelector<HTMLElement>(".studio-scroll") ??
          null;
        if (readScroller?.isConnected) data.readTop = Math.round(readScroller.scrollTop);
        if (els.edit?.isConnected) data.editTop = Math.round(els.edit.scrollTop);
        if (els.immersive?.isConnected) data.immersiveTop = Math.round(els.immersive.scrollTop);
        if (pane) data.pane = pane;
        if (Object.keys(data).length === 0) return;
        try {
          // 与已有记录合并：切换模式时各自只更新自己那几个字段，不覆盖另一种模式的位置
          let previous: Record<string, unknown> = {};
          try {
            const raw = window.localStorage.getItem(key);
            if (raw) previous = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            previous = {};
          }
          window.localStorage.setItem(key, JSON.stringify({ ...previous, ...data }));
        } catch {
          // 隐私模式忽略
        }
      },
      []
    );

    // 用 layoutEffect：卸载清理发生在 DOM 节点被移除之前，能读到真实 scrollTop
    useLayoutEffect(() => {
      const root = scrollRootRef.current;
      if (!root || !scrollStorageKey) return;
      // 模式切换时 DOM 会换，钩子在这一帧绑定到的就是当前模式的真实节点
      const els = {
        read: readRef.current,
        readScroller: readScrollerRef.current,
        edit: editRef.current,
        immersive: root.querySelector<HTMLElement>(".studio-immersive"),
      };
      let timer: number | null = null;
      const flush = () => {
        if (timer !== null) {
          window.clearTimeout(timer);
          timer = null;
        }
        // 恢复完成前不写：StrictMode 的 effect 重放、刚打开就刷新都会把
        // 「上次位置」覆盖成 0
        if (!scrollSaveArmedRef.current) return;
        saveScroll(scrollStorageKey, els, lastScrollPaneRef.current);
      };
      const onScroll = (event: Event) => {
        const target = event.target as Node | null;
        if (!scrollSaveArmedRef.current) return;
        // 记录最后滚动的是哪一侧。非用户触发的滚动（脚本赋值 / 左右联动同步）
        // 只在静默窗之外才算数，避免把「阅读→源码」的联动误判成用户在编辑源码。
        const inSyncWindow = performance.now() < suppressScrollSyncUntilRef.current;
        if (event.isTrusted || !inSyncWindow) {
          if (els.edit && target === els.edit) lastScrollPaneRef.current = "edit";
          else if (els.immersive && target === els.immersive) lastScrollPaneRef.current = "immersive";
          else if (els.read && target instanceof Node && els.read.contains(target)) {
            lastScrollPaneRef.current = "read";
          }
        }
        if (timer !== null) return;
        timer = window.setTimeout(() => {
          timer = null;
          saveScroll(scrollStorageKey, els, lastScrollPaneRef.current);
        }, 150);
      };
      // 真正的「用户想滚动」信号：滚轮 / 触摸 / 按下滚动条 / 键盘翻页 / 输入。
      // 注意 scroll 事件即使是脚本赋值也会是 isTrusted，不能用来判断用户意图
      // （新手引导、焦点恢复、滚动锚定都会触发 trusted scroll）。
      const markUserInput = () => {
        scrollUserInteractedRef.current = true;
        scrollSaveArmedRef.current = true;
      };
      // 刷新 / 关闭 / 切到后台时立刻落盘：滚动后马上按 F5 也不会丢掉位置
      const onPageHide = () => flush();
      const onVisibility = () => {
        if (document.visibilityState === "hidden") flush();
      };
      root.addEventListener("scroll", onScroll, { passive: true, capture: true });
      const userInputTypes = ["wheel", "pointerdown", "touchstart"] as const;
      userInputTypes.forEach((type) =>
        root.addEventListener(type, markUserInput, { passive: true, capture: true })
      );
      const onKeyDown = (event: KeyboardEvent) => {
        if (
          event.key === "PageDown" ||
          event.key === "PageUp" ||
          event.key === "ArrowDown" ||
          event.key === "ArrowUp" ||
          event.key === "Home" ||
          event.key === "End" ||
          event.key === " "
        ) {
          markUserInput();
        }
      };
      window.addEventListener("keydown", onKeyDown, true);
      // 直接绑到真正的滚动容器上（虚拟列表 scroller / textarea / 写作页），
      // 不依赖事件冒泡/捕获的路径，换 DOM 结构也不会漏
      const directTargets = [
        readScrollerRef.current ?? els.read?.querySelector<HTMLElement>(".studio-scroll") ?? null,
        els.edit,
        els.immersive,
      ].filter((el): el is HTMLElement => Boolean(el));
      directTargets.forEach((el) => el.addEventListener("scroll", onScroll, { passive: true }));
      window.addEventListener("pagehide", onPageHide);
      document.addEventListener("visibilitychange", onVisibility);
      return () => {
        root.removeEventListener("scroll", onScroll, { capture: true });
        userInputTypes.forEach((type) =>
          root.removeEventListener(type, markUserInput, { capture: true })
        );
        window.removeEventListener("keydown", onKeyDown, true);
        directTargets.forEach((el) => el.removeEventListener("scroll", onScroll));
        window.removeEventListener("pagehide", onPageHide);
        document.removeEventListener("visibilitychange", onVisibility);
        // 卸载 / 切模式前落一次盘
        flush();
      };
    }, [saveScroll, scrollStorageKey, writingMode]);

    useEffect(() => {
      if (!scrollStorageKey) return;
      const token = `${scrollStorageKey}:${writingMode}`;
      if (scrollRestoredTokenRef.current === token) {
        scrollSaveArmedRef.current = true;
        return;
      }

      let saved: {
        readIndex?: number;
        readTop?: number;
        editTop?: number;
        immersiveTop?: number;
        pane?: "read" | "edit" | "immersive";
      } | null = null;
      try {
        const raw = window.localStorage.getItem(scrollStorageKey);
        saved = raw ? JSON.parse(raw) : null;
      } catch {
        saved = null;
      }
      if (!saved) {
        scrollRestoredTokenRef.current = token;
        scrollSaveArmedRef.current = true;
        return;
      }

      scrollUserInteractedRef.current = false;
      const timers: number[] = [];
      // 只还原用户最后停留的那一侧，避免恢复阅读位置时把源码位置联动带走
      const savedPane =
        saved.pane === "read" || saved.pane === "edit" || saved.pane === "immersive"
          ? saved.pane
          : null;
      const restoreRead = savedPane === null || savedPane === "read";
      const restoreEdit = savedPane === null || savedPane === "edit";
      const apply = () => {
        if (scrollUserInteractedRef.current) return;
        // 恢复期间不触发左右联动，避免阅读侧的位置把源码侧带偏；
        // 只恢复源码位置时给更长的静默窗，防止阅读面板挂载时的滚动反推源码
        suppressScrollSyncUntilRef.current =
          performance.now() + (savedPane === "edit" ? 1500 : 600);
        if (writingMode === "immersive") {
          const scroller = scrollRootRef.current?.querySelector<HTMLElement>(".studio-immersive");
          if (scroller && typeof saved?.immersiveTop === "number") {
            scroller.scrollTop = saved.immersiveTop;
          }
        } else {
          if (restoreEdit && editRef.current && typeof saved?.editTop === "number") {
            editRef.current.scrollTop = saved.editTop;
          }
          if (!restoreRead) return;
          if (typeof saved?.readTop === "number") {
            const scroller =
              readScrollerRef.current ??
              readRef.current?.querySelector<HTMLElement>(".studio-scroll") ??
              null;
            // 优先还原原始 scrollTop：块粒度粗时按块定位会跳回块首
            if (scroller) scroller.scrollTop = saved.readTop;
          } else if (typeof saved?.readIndex === "number" && virtuosoRef.current && blocks.length > 0) {
            virtuosoRef.current.scrollToIndex({
              index: Math.min(saved.readIndex, blocks.length - 1),
              align: "start",
            });
          }
        }
      };

      // 首帧虚拟列表没测量完、图片/Mermaid 后加载、新手引导/焦点恢复都可能
      // 在稍晚的时候改动滚动位置。这里在 4s 内多次校准；只有滚轮 / 触摸 /
      // 键盘翻页这类真实用户输入才会让它停手。
      apply();
      const retries = [120, 420, 900, 1400, 2600, 4000];
      retries.forEach((delay) => {
        timers.push(
          window.setTimeout(() => {
            apply();
            if (delay === 1400) {
              scrollRestoredTokenRef.current = token;
              scrollSaveArmedRef.current = true;
            }
          }, delay)
        );
      });

      return () => {
        timers.forEach((t) => window.clearTimeout(t));
      };
    }, [scrollStorageKey, writingMode, blocks.length]);

    /** 每个标题落在哪一块（目录跳转 / 滚动反查章节都用它） */
    const headingBlockIndex = useMemo(
      () => headings.map((h) => blockIndexForLine(blocks, h.line)),
      [headings, blocks]
    );

    /* ── 文档内搜索（Ctrl+F）──
     * 虚拟化之后没渲染的块在 DOM 里不存在，只查 DOM 会漏结果。
     * 所以：源级统计总数与每块命中数，DOM 级只负责把当前块里的命中画出来。
     */
    const [searchOpen, setSearchOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [currentIndex, setCurrentIndex] = useState(0);
    const searchInputRef = useRef<HTMLInputElement>(null);

    const matchIndex = useMemo(() => {
      if (!searchOpen || !query.trim()) return null;
      const perBlock = blocks.map((b) => countMatches(stripMarkdownSyntax(b.rawSource), query));
      const prefix: number[] = [];
      let total = 0;
      for (const n of perBlock) {
        prefix.push(total);
        total += n;
      }
      return { perBlock, prefix, total };
    }, [searchOpen, query, blocks]);
    const matchCount = matchIndex?.total ?? 0;

    // 供 rAF 回调读取最新值（避免把它们写进依赖导致反复重建）
    const searchRef = useRef<{ open: boolean; query: string; current: number }>({
      open: false,
      query: "",
      current: 0,
    });
    useEffect(() => {
      searchRef.current = { open: searchOpen, query, current: currentIndex };
    }, [searchOpen, query, currentIndex]);

    // 把当前命中的 <mark> 标成 is-current（重渲染/补高亮后要重新贴一次）
    const markCurrentRef = useRef<{ blockIndex: number; inBlock: number } | null>(null);
    const applyCurrentMark = useCallback(() => {
      const pos = markCurrentRef.current;
      const root = readRef.current;
      if (!pos || !root) return;
      const host = root.querySelector<HTMLElement>(`[data-block-index="${pos.blockIndex}"]`);
      if (!host) return;
      const marks = Array.from(host.querySelectorAll<HTMLElement>("mark[data-studio-find]"));
      marks.forEach((m) => m.classList.remove("is-current"));
      const target = marks[Math.min(pos.inBlock, marks.length - 1)];
      target?.classList.add("is-current");
    }, []);

    /** 给当前已渲染的块补高亮（搜索中、渲染范围变化时都要补） */
    const highlightRendered = useCallback(() => {
      const { open, query: q } = searchRef.current;
      // 不在搜索状态时直接返回：rangeChanged 在滚动中会连续触发，
      // 没必要为了「清高亮」每次都遍历一遍已渲染的 DOM（关闭搜索时已显式清过）
      if (!open || !q.trim()) return;
      const root = readRef.current;
      if (!root) return;
      root.querySelectorAll<HTMLElement>("[data-block-index]").forEach((node) => {
        highlightMatches(node, q);
      });
      applyCurrentMark();
    }, [applyCurrentMark]);

    const highlightRafRef = useRef<number | null>(null);
    const scheduleHighlight = useCallback(() => {
      if (highlightRafRef.current !== null) return;
      highlightRafRef.current = requestAnimationFrame(() => {
        highlightRafRef.current = null;
        highlightRendered();
      });
    }, [highlightRendered]);

    // Ctrl+F 打开面板内搜索（拦截浏览器原生查找，统一在阅读面板高亮）
    useEffect(() => {
      function handleKeyDown(event: KeyboardEvent) {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
          // TipTap 模式没有 Virtuoso 阅读面板，搜索高亮无处可画，交回浏览器原生查找
          if (writingMode === "immersive") return;
          event.preventDefault();
          // 高亮画在阅读面板上：原文被收起时先恢复预览，否则搜索不可见
          if (!readOnly && !focusMode) setPreviewHidden(false);
          setSearchOpen(true);
          requestAnimationFrame(() => searchInputRef.current?.select());
        }
      }
      window.addEventListener("keydown", handleKeyDown);
      return () => window.removeEventListener("keydown", handleKeyDown);
    }, [readOnly, writingMode]);

    /** 跳到第 globalIndex 次命中：先滚到它所在的块，再在该块 DOM 里贴高亮 */
    const scrollToMatch = useCallback(
      (globalIndex: number) => {
        const idx = matchIndex;
        if (!idx || idx.total === 0) return;
        const wrapped = ((globalIndex % idx.total) + idx.total) % idx.total;

        // 二分找出该命中属于哪一块，以及是块内第几次
        let lo = 0;
        let hi = idx.perBlock.length - 1;
        let blockIndex = 0;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (idx.prefix[mid] + idx.perBlock[mid] > wrapped) {
            blockIndex = mid;
            hi = mid - 1;
          } else {
            lo = mid + 1;
          }
        }
        const inBlock = wrapped - idx.prefix[blockIndex];

        setCurrentIndex(wrapped);
        markCurrentRef.current = { blockIndex, inBlock };
        virtuosoRef.current?.scrollToIndex({ index: blockIndex, align: "center" });

        requestAnimationFrame(() => {
          highlightRendered();
          const host = readRef.current?.querySelector<HTMLElement>(
            `[data-block-index="${blockIndex}"]`
          );
          const marks = host
            ? Array.from(host.querySelectorAll<HTMLElement>("mark[data-studio-find]"))
            : [];
          const target = marks[Math.min(inBlock, marks.length - 1)];
          target?.scrollIntoView({ block: "center", behavior: "smooth" });
        });
      },
      [matchIndex, highlightRendered]
    );

    // 查询变化 / 打开搜索：重新统计并跳到第一次命中
    useEffect(() => {
      if (!searchOpen) {
        markCurrentRef.current = null;
        clearHighlights(readRef.current);
        return;
      }
      if (!query.trim() || matchCount === 0) {
        markCurrentRef.current = null;
        clearHighlights(readRef.current);
        setCurrentIndex(0);
        return;
      }
      scrollToMatch(0);
      // scrollToMatch 依赖 matchIndex，会在查询变化时重建，这里只需跟着查询走
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [searchOpen, query, matchCount]);

    /* ── 目录联动 ──────────────────────────────────────────────────
     * 阅读面板滚动时反查「视口顶部所在的块 → 该块之前最后一个标题」，
     * 上报给顶层的目录面板做高亮。这是优化前没有的能力（原来只有点击高亮）。
     *
     * 不能只用 range.startIndex 做二分：一个块里可能有好几个标题（短小节会被
     * 合并到同一块），块粒度会让高亮落在块内最后一个标题上——表现就是刚打开
     * 笔记却高亮到后面某一节。这里改为量已渲染标题的真实位置，块内也能精确到节。
     */
    const lastReportedHeadingRef = useRef<number | null>(null);
    const headingRafRef = useRef<number | null>(null);
    const rangeRef = useRef<ListRange | null>(null);

    const reportActiveHeading = useCallback(() => {
      headingRafRef.current = null;
      if (headingBlockIndex.length === 0) return;

      const root = readRef.current;
      const scroller =
        readScrollerRef.current ??
        root?.querySelector<HTMLElement>(".studio-scroll") ??
        null;
      // 与页面顶部留出一点距离，避免刚滚到标题上沿就提前切换
      const threshold = 120;
      let currentBlock = rangeRef.current?.startIndex ?? 0;

      // 1) 找出阈值线所在的块（Virtuoso 的 startIndex 含上方缓冲，不能直接用）
      let measured = false;
      if (root && scroller) {
        const scrollerTop = scroller.getBoundingClientRect().top;
        let bestTop = -Infinity;
        root.querySelectorAll<HTMLElement>("[data-block-index]").forEach((el) => {
          const top = el.getBoundingClientRect().top - scrollerTop;
          if (top <= threshold && top > bestTop) {
            bestTop = top;
            currentBlock = Number(el.dataset.blockIndex);
          }
        });
        measured = bestTop !== -Infinity;
      }

      // 2) 当前块里可能包含多个标题：取阈值线上方最后一个
      let next: number | null = null;
      if (measured && root && scroller) {
        const host = root.querySelector<HTMLElement>(
          `[data-block-index="${currentBlock}"]`
        );
        const firstHeading = headingBlockIndex.indexOf(currentBlock);
        if (host && firstHeading >= 0) {
          const scrollerTop = scroller.getBoundingClientRect().top;
          host.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6").forEach((el, offset) => {
            if (el.getBoundingClientRect().top - scrollerTop <= threshold) {
              next = firstHeading + offset;
            }
          });
        }
      }

      // 3) 当前块还没滚到任何标题 → 回退到更早块里最后一个标题
      if (next === null) {
        let lo = 0;
        let hi = headingBlockIndex.length - 1;
        let found = -1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (headingBlockIndex[mid] < currentBlock) {
            found = mid;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }
        next = found >= 0 ? found : null;
      }

      // 夹紧到合法范围，防止块内标题数量与提取结果不一致时越界
      if (next !== null) next = Math.min(next, headingBlockIndex.length - 1);

      if (next !== lastReportedHeadingRef.current) {
        lastReportedHeadingRef.current = next;
        onActiveHeadingIndexChange?.(next);
      }
    }, [headingBlockIndex, onActiveHeadingIndexChange]);

    const handleRangeChanged = useCallback(
      (range: ListRange) => {
        rangeRef.current = range;
        // 搜索中：新滑进渲染范围的块要补上高亮
        scheduleHighlight();
        if (headingRafRef.current !== null) return;
        headingRafRef.current = requestAnimationFrame(reportActiveHeading);
      },
      [reportActiveHeading, scheduleHighlight]
    );

    // 块内滚动（跨节但没换块）不会触发 rangeChanged，这里补一个滚动监听
    useEffect(() => {
      const scroller =
        readScrollerRef.current ??
        readRef.current?.querySelector<HTMLElement>(".studio-scroll") ??
        null;
      if (!scroller) return;
      const onScroll = () => {
        if (headingRafRef.current !== null) return;
        headingRafRef.current = requestAnimationFrame(reportActiveHeading);
      };
      scroller.addEventListener("scroll", onScroll, { passive: true });
      return () => {
        scroller.removeEventListener("scroll", onScroll);
      };
    }, [reportActiveHeading, writingMode, readOnly, previewHidden]);

    useEffect(() => {
      return () => {
        if (highlightRafRef.current !== null) cancelAnimationFrame(highlightRafRef.current);
        if (headingRafRef.current !== null) cancelAnimationFrame(headingRafRef.current);
      };
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        scrollToHeading(text: string) {
          const target = text.trim();
          const headingIdx = headings.findIndex((h) => h.text.trim() === target);
          if (headingIdx < 0) return;
          const blockIndex = headingBlockIndex[headingIdx];
          if (blockIndex === undefined || blockIndex < 0) return;

          // 源码面板：把标题所在行滚到顶部并留 12px 余量，避免标题贴着编辑区上沿被顶栏视觉遮挡
          const edit = editRef.current;
          const heading = headings[headingIdx];
          if (edit) {
            const lines = edit.value.split("\n");
            let charIndex = 0;
            for (let i = 0; i < Math.min(heading.line, lines.length); i += 1) {
              charIndex += lines[i].length + 1;
            }
            // 这里给足静默窗：随后阅读面板的定位滚动不能反过来覆盖源码位置
            suppressScrollSyncUntilRef.current = performance.now() + 400;
            edit.scrollTop = Math.min(
              Math.max(0, measureWrappedOffset(edit, charIndex) - 12),
              Math.max(0, edit.scrollHeight - edit.clientHeight)
            );
          }

          // 阅读面板：先把所在的块滚进来（虚拟化后它可能还没渲染），再精确对齐到标题本身
          virtuosoRef.current?.scrollToIndex({ index: blockIndex, align: "start" });
          requestAnimationFrame(() => {
            const host = readRef.current?.querySelector<HTMLElement>(
              `[data-block-index="${blockIndex}"]`
            );
            if (!host) return;
            for (const h of host.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")) {
              if (h.textContent?.trim() === target) {
                // 用即时滚动：平滑动画会在静默窗结束后继续派发滚动事件，把源码位置带偏
                h.scrollIntoView({ block: "start" });
                return;
              }
            }
          });
        },
      }),
      [headings, headingBlockIndex]
    );

    /* ── 左右面板滚动联动 ──────────────────────────────────────────
     * 规则：滚轮只滚当前面板（两侧独立）；拖滚动条 / 键盘翻页才联动另一侧。
     * 实现上不区分滚动来源，而是用「滚轮手势时间窗」标记：窗口内的滚动事件
     * 一律视为本人操作，不反向驱动另一侧。
     *
     * 另有三条约束（都是踩过的坑）：
     *   1. 只处理用户滚动（event.isTrusted）。脚本赋值 scrollTop、Virtuoso
     *      测量块高后修正位置也会触发 scroll；处理它们会让两侧互相拉扯，
     *      表现就是滚动时一闪一闪的抽搐。
     *   2. 程序同步后开一个 180ms 静默窗，兜住浏览器/虚拟列表的异步位置修正。
     *   3. 阅读侧先换算成源码行号，再使用编辑器的实际行高定位。
     */
    const wheelUntilRef = useRef(0);
    const markWheel = useCallback(() => {
      wheelUntilRef.current = performance.now() + WHEEL_SUPPRESS_MS;
    }, []);

    const suppressScrollSync = useCallback(() => {
      suppressScrollSyncUntilRef.current = performance.now() + 180;
    }, []);

    /** 阅读 → 编辑：找第一个与视口相交的已渲染块，按块内偏移换算成源码行 */
    const syncFromRead = useCallback(() => {
      if (readOnly || focusMode || writingMode !== "markdown") return;
      // 原文收起时阅读面板不可见，不能由它反向驱动源码位置
      if (previewHidden) return;
      if (performance.now() < wheelUntilRef.current) return;
      if (performance.now() < suppressScrollSyncUntilRef.current) return;
      const edit = editRef.current;
      const read = readRef.current;
      if (!edit || !read || blocks.length <= 1) return;

      const viewportTop = read.getBoundingClientRect().top;
      let blockIndex = 0;
      let intraRatio = 0;
      for (const node of read.querySelectorAll<HTMLElement>("[data-block-index]")) {
        const rect = node.getBoundingClientRect();
        if (rect.bottom > viewportTop) {
          blockIndex = Number(node.dataset.blockIndex);
          // 视口顶部落在这一块的什么位置（0 = 块顶，1 = 块底）。
          // 只用 startLine 会让编辑面板按块跳变，加上块内偏移才连续。
          if (rect.height > 0) {
            intraRatio = Math.min(
              1,
              Math.max(0, (viewportTop - rect.top) / rect.height)
            );
          }
          break;
        }
      }

      const startLine = blocks[blockIndex]?.startLine ?? 0;
      const nextLine = blocks[blockIndex + 1]?.startLine ?? totalSourceLines;
      const line = startLine + intraRatio * Math.max(0, nextLine - startLine);
      const lineHeight = Number.parseFloat(getComputedStyle(edit).lineHeight) || 28;
      suppressScrollSync();
      edit.scrollTop = Math.min(
        line * lineHeight,
        Math.max(0, edit.scrollHeight - edit.clientHeight)
      );
    }, [blocks, focusMode, previewHidden, readOnly, suppressScrollSync, totalSourceLines, writingMode]);

    const scrollReadToSourceLine = useCallback(
      (line: number, intraRatio: number) => {
        const scroller = readScrollerRef.current;
        if (!scroller) return;

        const targetBlock = blockIndexForLine(blocks, Math.floor(line));
        if (targetBlock < 0) return;

        const alignBlock = () => {
          const host = readRef.current?.querySelector<HTMLElement>(
            `[data-block-index="${targetBlock}"]`
          );
          if (!host) return false;
          const scrollerRect = scroller.getBoundingClientRect();
          const blockTop =
            host.getBoundingClientRect().top - scrollerRect.top + scroller.scrollTop;
          suppressScrollSync();
          scroller.scrollTop = blockTop + intraRatio * host.offsetHeight;
          return true;
        };

        if (alignBlock()) return;

        virtuosoRef.current?.scrollToIndex({
          index: targetBlock,
          align: "start",
        });
        requestAnimationFrame(() => requestAnimationFrame(alignBlock));
      },
      [blocks, suppressScrollSync]
    );

    useEffect(() => {
      if (readOnly || focusMode || writingMode !== "markdown") return;
      const read = readRef.current;
      if (!read) return;
      let raf: number | null = null;
      const onScroll = (event: Event) => {
        // 脚本滚动 / 虚拟列表自身修正位置的滚动不是用户意图
        if (!event.isTrusted) return;
        if (raf !== null) return;
        raf = requestAnimationFrame(() => {
          raf = null;
          syncFromRead();
        });
      };
      // 滚动不冒泡，但能在捕获阶段拿到内部滚动容器的滚动
      read.addEventListener("scroll", onScroll, { passive: true, capture: true });
      // 滚轮手势：本面板自己滚，不联动源码面板
      read.addEventListener("wheel", markWheel, { passive: true, capture: true });
      return () => {
        read.removeEventListener("scroll", onScroll, { capture: true });
        read.removeEventListener("wheel", markWheel, { capture: true });
        if (raf !== null) cancelAnimationFrame(raf);
      };
    }, [markWheel, focusMode, readOnly, syncFromRead, writingMode]);

    /** 编辑 → 阅读：按文本框顶部对应的源码行定位到阅读块 */
    const syncFromEdit = useCallback(
      (event: ReactUIEvent<HTMLTextAreaElement>) => {
        if (previewHidden) return;
        if (!event.nativeEvent.isTrusted) return;
        if (performance.now() < wheelUntilRef.current) return;
        if (performance.now() < suppressScrollSyncUntilRef.current) return;
        if (editSyncRafRef.current !== null) return;

        editSyncRafRef.current = requestAnimationFrame(() => {
          editSyncRafRef.current = null;
          const edit = editRef.current;
          if (!edit || blocks.length <= 1) return;

          const lineHeight = Number.parseFloat(getComputedStyle(edit).lineHeight) || 28;
          const line = Math.min(
            Math.max(0, edit.scrollTop / lineHeight),
            Math.max(0, totalSourceLines - 1)
          );
          const targetBlock = blockIndexForLine(blocks, Math.floor(line));
          const startLine = blocks[targetBlock]?.startLine ?? 0;
          const nextLine = blocks[targetBlock + 1]?.startLine ?? totalSourceLines;
          const intraRatio =
            nextLine > startLine
              ? Math.min(1, Math.max(0, (line - startLine) / (nextLine - startLine)))
              : 0;
          scrollReadToSourceLine(line, intraRatio);
        });
      },
      [blocks, previewHidden, scrollReadToSourceLine, totalSourceLines]
    );

    // 卸载时取消尚未执行的编辑区同步
    useEffect(() => {
      return () => {
        if (editSyncRafRef.current !== null) {
          cancelAnimationFrame(editSyncRafRef.current);
        }
      };
    }, []);

    // 阅读面板选区 → 弹出「问 AI」；选区滚动时工具条跟随（selectionchange 在滚动时不触发）
    useEffect(() => {
      if (!selectionActionEnabled) {
        setSelection(null);
        return;
      }
      function handleSelectionChange() {
        const sel = window.getSelection();
        const read = readRef.current;
        if (!sel || sel.isCollapsed || !read) {
          activeSelectionRef.current = null;
          setSelection(null);
          return;
        }
        if (!read.contains(sel.anchorNode) && !read.contains(sel.focusNode)) {
          activeSelectionRef.current = null;
          setSelection(null);
          return;
        }
        const text = sel.toString().trim();
        if (!text || text.length > 2000) {
          activeSelectionRef.current = null;
          setSelection(null);
          return;
        }
        const range = sel.getRangeAt(0);
        activeSelectionRef.current = { range, text };
        const rect = range.getBoundingClientRect();
        setSelection({
          text,
          x: Math.min(Math.max(rect.left + rect.width / 2, 150), window.innerWidth - 150),
          y: Math.max(rect.top, 88),
        });
      }
      // 阅读面板滚动：重算工具条位置；选区滚出视口则收起，滚回可见时恢复
      function handleReadScroll() {
        const active = activeSelectionRef.current;
        if (!active) return;
        const rect = active.range.getBoundingClientRect();
        if (
          rect.width === 0 ||
          rect.height === 0 ||
          rect.bottom < 0 ||
          rect.top > window.innerHeight
        ) {
          setSelection(null);
          return;
        }
        setSelection({
          text: active.text,
          x: Math.min(Math.max(rect.left + rect.width / 2, 150), window.innerWidth - 150),
          y: Math.max(rect.top, 88),
        });
      }
      document.addEventListener("selectionchange", handleSelectionChange);
      // 滚动事件挂在阅读面板外层（Virtuoso 自己管理内部滚动节点）
      const read = readRef.current;
      read?.addEventListener("scroll", handleReadScroll, { passive: true, capture: true });
      return () => {
        document.removeEventListener("selectionchange", handleSelectionChange);
        read?.removeEventListener("scroll", handleReadScroll, { capture: true });
      };
    }, [selectionActionEnabled]);

    function handleAction() {
      if (!selection) return;
      if (!selectionActionEnabled) return;
      onSelectionActionRef.current?.(selection.text);
      setSelection(null);
    }

    function goNextMatch() {
      if (matchCount === 0) return;
      scrollToMatch(currentIndex + 1);
    }

    function goPrevMatch() {
      if (matchCount === 0) return;
      scrollToMatch(currentIndex - 1);
    }

    function closeSearch() {
      setSearchOpen(false);
      setQuery("");
      setCurrentIndex(0);
      markCurrentRef.current = null;
      clearHighlights(readRef.current);
    }

    function handleSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
      if (event.key === "Enter") {
        event.preventDefault();
        if (event.shiftKey) goPrevMatch();
        else goNextMatch();
      } else if (event.key === "Escape") {
        event.preventDefault();
        closeSearch();
      }
    }

    // 沉浸创作：整块交给 TipTap，阅读 / 源码两栏都不挂载
    if (writingMode === "immersive") {
      const editor = (
        <ImmersiveEditor
          value={value}
          onChange={onChange}
          prefs={immersivePrefs}
          // 专注态（以及宿主只读）下不可编辑
          readOnly={readOnly || focusMode}
          plainText
        />
      );
      const pageStyle = { maxWidth: `calc(${immersivePrefs.measure}rem + 4rem)` };
      return (
        // studio-stage-inset：写作模式下按两侧浮层面板宽度内缩，正文在两者之间居中
        // 专注态也贴顶：顶栏是浮层，不再为它留一条顶部横条
        <div ref={scrollRootRef} className="studio-stage-inset absolute inset-x-0 top-0 bottom-0 flex justify-center">
          {focusMode ? (
            <>
              {/* 专注态：纸张只做「不滚动」的背景层，滚动层铺满整个舞台，
                  滚动条因此贴在窗口最右侧，和 Markdown 专注态一致；
                  正文列仍由 .studio-immersive-inner 居中，位置与纸张对齐 */}
              <div
                aria-hidden
                className="studio-page studio-page-backdrop w-full"
                style={pageStyle}
              />
              <div className="studio-focus-scroll relative h-full w-full">{editor}</div>
            </>
          ) : (
            /* 一页纸：正文列独立底色，两侧露出书桌底色；设置 / AI 面板浮层覆盖在两侧 */
            <div className="studio-page h-full w-full" style={pageStyle}>
              {editor}
            </div>
          )}
        </div>
      );
    }

    return (
      <div
        ref={scrollRootRef}
        className={`absolute inset-x-0 bottom-0 grid transition-[grid-template-columns] duration-300 ease-in-out ${
          // 专注模式顶栏浮层化，正文从顶栏下方开始（底色依旧铺满整块，不出现异色横条）
          focusMode ? "top-14" : "top-0"
        }`}
        style={{
          gridTemplateColumns: diff
            ? "minmax(0,1fr) minmax(0,1fr)"
            : !readOnly && !focusMode && writingMode === "markdown"
              ? previewHidden
                ? "0fr minmax(0,1fr)"
                : "minmax(0,1fr) minmax(0,1fr)"
              : "minmax(0,1fr) 0fr",
        }}
      >
        {/* 阅读面板（虚拟化：只渲染视口附近的块） */}
        <div className="min-w-0 overflow-hidden">
          <div ref={readRef} className="studio-read h-full">
            <Virtuoso
              ref={virtuosoRef}
              scrollerRef={setReadScroller}
              className="studio-scroll"
              style={{ height: "100%" }}
              data={blocks}
              components={READ_PANE_COMPONENTS}
              defaultItemHeight={600}
              // 上下都多留一屏左右的缓冲，快速滚动不容易白屏
              increaseViewportBy={{ top: 900, bottom: 900 }}
              rangeChanged={handleRangeChanged}
              itemContent={(index, block) => (
                // data-block-index 是搜索与目录定位的锚点
                <div className="mx-auto max-w-3xl px-8" data-block-index={index}>
                  <MarkdownRenderer content={block.source} />
                </div>
              )}
            />
          </div>
        </div>

        {/* 编辑面板 */}
        <div className="min-w-0 overflow-hidden">
          {diff ? (
            <div className="h-full border-l border-white/8">
              <InlineDiff {...diff} />
            </div>
          ) : (
            !readOnly && (
              <div className={`h-full ${previewHidden ? "" : "border-l border-white/8"}`}>
              {/* 源码区与阅读区同尺寸：textarea 铺满整栏（滚动条贴住右边缘、满高），
                  再用内边距把文字收进与左侧正文一致的居中列（max-w-3xl + 左右 2rem）。
                  内边距按栏宽百分比计算，收起目录 / AI 面板导致分栏变宽时自动重算。 */}
              <textarea
                ref={editRef}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                onScroll={syncFromEdit}
                onWheel={markWheel}
                // 专注模式只读：两种写作模式下都无法编辑文本
                readOnly={focusMode}
                spellCheck={false}
                placeholder="从这里开始记录，支持Mermaid和Markdown语法"
                style={{
                  paddingLeft: "max(2rem, calc((100% - 48rem) / 2 + 2rem))",
                  paddingRight: "max(2rem, calc((100% - 48rem) / 2 + 2rem))",
                }}
                className="studio-edit-textarea studio-scroll h-full w-full resize-none bg-transparent py-8 font-mono text-sm leading-7 outline-none"
              />
              </div>
            )
          )}
        </div>

        {/* 原文显隐开关：固定在编辑区右上角（避开居中的拖拽把手） */}
        {!diff && !readOnly && !focusMode && writingMode === "markdown" && !searchOpen && (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  onClick={() => setPreviewHidden((v) => !v)}
                  aria-label={previewHidden ? "显示原文" : "隐藏原文"}
                  className="group absolute left-1/2 -translate-x-15  top-1 z-20 flex size-6 items-center justify-center rounded-md border border-foreground/10 bg-background/70 backdrop-blur transition-colors hover:border-foreground/25"
                >
                  <Bookmark
                    weight={previewHidden ? "fill" : "regular"}
                    className={`size-3.5 text-[color:var(--studio-link)] transition-opacity group-hover:opacity-100 ${previewHidden ? "opacity-90" : "opacity-55"
                      }`}
                  />
                </button>
              }
            />
            <TooltipContent side="bottom" className="text-xs font-medium">
              {previewHidden ? "显示原文" : "隐藏原文"}
            </TooltipContent>
          </Tooltip>
        )}
        {/* 文档内搜索栏（Ctrl+F） */}
        {searchOpen && (
          <div className="absolute right-4 top-3 z-30 flex items-center gap-1.5 rounded-lg border border-white/12 bg-background/95 p-1.5 pl-2.5 shadow-xl backdrop-blur">
            <MagnifyingGlass className="size-3.5 shrink-0 text-muted-foreground/70" />
            <input
              ref={searchInputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="搜索文档"
              className="w-44 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground/60"
            />
            <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground/80">
              {query ? (matchCount > 0 ? `${currentIndex + 1}/${matchCount}` : "0/0") : ""}
            </span>
            <button
              type="button"
              onClick={goPrevMatch}
              title="上一个 (Shift+Enter)"
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-white/6 hover:text-foreground"
            >
              <CaretUp className="size-3" weight="bold" />
            </button>
            <button
              type="button"
              onClick={goNextMatch}
              title="下一个 (Enter)"
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-white/6 hover:text-foreground"
            >
              <CaretDown className="size-3" weight="bold" />
            </button>
            <button
              type="button"
              onClick={closeSearch}
              title="关闭 (Esc)"
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-white/6 hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </div>
        )}

        {/* 选区浮动工具条 */}
        {selectionActionEnabled && selection && (
          <div
            className="fixed z-50 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border border-foreground/12 bg-background/95 p-1 shadow-xl backdrop-blur"
            style={{ left: selection.x, top: selection.y - 46 }}
          >
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleAction}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-foreground/10"
            >
              <ChatCircleText className="size-3.5" />
              问织宝
            </button>
          </div>
        )}
      </div>
    );
  }
);
