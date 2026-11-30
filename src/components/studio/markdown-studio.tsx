"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowCounterClockwise,
  ArrowsInSimple,
  ArrowsOutSimple,
  BookOpen,
  CaretLeft,
  ChatCircleText,
  Check,
  CheckCircle,
  CaretDown,
  Code,
  Columns,
  DotsSixVertical,
  DownloadSimple,
  Feather,
  List,
  Moon,
  PencilSimple,
  Sliders,
  Snowflake,
  Sparkle,
  Spinner,
  Sun,
  TextAa,
  TreeEvergreen,
  WarningCircle,
  X,
  CloudSun,
  Leaf,
  type IconWeight,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { EditorPane, type EditorPaneHandle, type WritingMode } from "./editor-pane";
import type { InlineDiffProps } from "@/components/notes/inline-diff";
import { OutlinePanel } from "./outline-panel";
import { FocusOutline } from "./focus-outline";
import { AiChatPanel, type AiChatThread } from "./ai-chat-panel";
import { useImmersivePrefs, IMMERSIVE_LIMITS, type ImmersivePrefs } from "./use-immersive-prefs";
import { IMMERSIVE_MAX_CHARS } from "./immersive-editor";
import {
  findIncompatibleSyntax,
  IMMERSIVE_INCOMPATIBLE_LABEL,
} from "@/lib/studio/immersive-compat";
import { countWords } from "@/lib/studio/word-count";
import {
  DiagramImportProvider,
  type ImportDiagramFn,
} from "@/components/ai/diagram-import-context";
import { extractHeadings } from "@/lib/studio/outline";
import { SCENE_BACKGROUNDS } from "@/lib/scene-backgrounds";
import { useStudioTheme, type StudioPreset, type CSSVarStyle } from "./use-studio-theme";
import { writeStudioPrefsCookie, type StudioThemeValue } from "@/lib/studio/prefs-cookie";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import AccordionGallery, { type GalleryItem } from "./accordion-gallery";
import type { BgGalleryItem } from "./bg-accordion-gallery";
import { driver, type DriveStep } from "driver.js";
import "driver.js/dist/driver.css";
import "@/styles/onboarding.css";

// ── 文档工作台独立引导（三栏拖拽换位）──────────────────────────────
// 与站外全站引导（OnboardingProvider）完全独立：进入文档工作台自动播放，
// 看过一次不再弹（localStorage 按版本记忆），改版时 bump DOC_TOUR_VERSION 即可重播。
const DOC_TOUR_VERSION = "v2";
const DOC_TOUR_KEY = `summer-checkin.doc-tour.${DOC_TOUR_VERSION}`;

function hasSeenDocTour(): boolean {
  try {
    return window.localStorage.getItem(DOC_TOUR_KEY) === "1";
  } catch {
    return false;
  }
}

function markDocTourSeen(): void {
  try {
    window.localStorage.setItem(DOC_TOUR_KEY, "1");
  } catch {
    // 隐私模式等场景忽略
  }
}

/** 高亮目标不在 DOM 或不可见（如移动端隐藏的面板）→ undefined，退化为居中弹层 */
function resolveTourElement(selector: string): Element | undefined {
  const el = document.querySelector(selector);
  if (!el) return undefined;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return undefined;
  return el;
}

/** 把当前文档工作台主题的 CSS 变量提升到 body（driver 弹层挂在 body 下，读不到
 *  .studio-root 作用域内的 --studio-* 变量），引导外观即贴合所选文档主题。 */
function applyDocTourThemeToBody() {
  const root = document.querySelector(".studio-root");
  if (!root) return;
  const cs = getComputedStyle(root);
  const set = (name: string, val: string) => document.body.style.setProperty(name, val);
  set("--tour-doc-bg", cs.getPropertyValue("--studio-base").trim() || "#000000");
  set("--tour-doc-heading", cs.getPropertyValue("--studio-heading").trim() || "#ffffff");
  set("--tour-doc-text", cs.getPropertyValue("--studio-text").trim() || "#e6e6e6");
  set("--tour-doc-muted", cs.getPropertyValue("--studio-text-muted").trim() || "#9aa4b2");
  set("--tour-doc-accent", cs.getPropertyValue("--studio-link").trim() || "#7dd3fc");
  document.body.classList.add("doc-tour-active");
}

function clearDocTourThemeFromBody() {
  document.body.classList.remove("doc-tour-active");
  for (const name of [
    "--tour-doc-bg",
    "--tour-doc-heading",
    "--tour-doc-text",
    "--tour-doc-muted",
    "--tour-doc-accent",
  ]) {
    document.body.style.removeProperty(name);
  }
}

export interface MarkdownStudioDocument {
  id: string;
  title: string;
  content: string;
}

export interface MarkdownStudioProps {
  document: MarkdownStudioDocument;
  onSave: (content: string) => Promise<void>;
  backHref: string;
  backLabel?: string;
  backNavigation?: "push" | "replace";
  onRename?: (title: string) => Promise<void>;
  /** 文档有改动时，返回前在后台触发的一次性动作（如重新拆分任务），不阻塞跳转。 */
  onExit?: () => Promise<void>;
  ai?: {
    context?: Record<string, string>;
    fetchLatest?: () => Promise<string | null>;
    /** AI 流结束后回调（note 宿主借此拉取 pending 提案渲染内联 diff） */
    onStreamEnd?: (info?: { claimedProposalWithoutTool?: boolean }) => void;
    /** AI 回复里的 mermaid 图「导入笔记」：由宿主生成提案并打开 diff；不传则不显示按钮 */
    onImportDiagram?: ImportDiagramFn;
  };
  /**
   * AI 提案内联对照：存在时正文区右侧换成 diff 视图、左侧照常渲染草稿正文。
   * 由笔记宿主管理状态与提交，工作台只负责透传给 EditorPane。
   */
  diffReview?: InlineDiffProps & { draftContent: string };
  /** 外部正文同步（应用提案后由宿主回写）；服务端已落库，不触发自动保存。
   *  nonce 保证每次提交都是新对象，即使内容相同也会同步一次。 */
  contentOverride?: { content: string; nonce: number };
  /** 新建计划跳转（?focusAi=1）：进入后自动聚焦 AI 输入框并预填引导语 */
  autoFocusAi?: boolean;
  readOnly?: boolean;
  /** 写作模式（markdown 源码 / immersive TipTap） */
  defaultWritingMode?: WritingMode;
  /**
   * 服务端从 cookie 解析出的上次主题。
   * 传入后 SSR 首帧直接就是上次的样子，避免进入笔记时顶栏先闪一下默认（雨林）配色。
   */
  initialTheme?: StudioThemeValue;
  /** 专注模式：true = 隐藏 AI、目录、顶栏（鼠标贴顶或 Alt 唤出）；默认 false = 显示全部 */
  defaultFocusMode?: boolean;
  /** 首次进入时隐藏左侧设置/目录与右侧 AI 面板（新建笔记走写作专注态时用） */
  defaultPanelsHidden?: boolean;
  /** 首次进入时强制展开设置/目录与 AI 面板，无视上次记忆（新建笔记用） */
  defaultPanelsOpen?: boolean;
  /** 宿主追加到顶栏右侧的自定义按钮（如笔记历史） */
  headerActions?: ReactNode;
  /** 宿主挂载在 studio-root 内的浮层（继承当前主题 CSS 变量，如历史版本抽屉） */
  overlay?: ReactNode;
  /** 写作模式变化时通知宿主（分享时按该模式记录排版） */
  onWritingModeChange?: (mode: WritingMode) => void;
}

type SaveState = "saved" | "dirty" | "saving" | "error";
type PanelKey = "outline" | "editor" | "ai";

const SAVE_DEBOUNCE_MS = 1200;
const AI_PANEL_WIDTH = 380;
const AI_PANEL_EXPANDED_WIDTH = 640;
const FOCUS_STATE_KEY = "studio-focus-mode:v1";
const WRITING_STATE_KEY = "studio-writing-mode:v1";
const OUTLINE_OPEN_KEY = "studio-outline-open:v1";
const AI_OPEN_KEY = "studio-ai-open:v1";

const WRITING_OPTIONS: {
  value: WritingMode;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { value: "markdown", label: "Markdown", hint: "左右对照，源码 + 渲染", icon: Code },
  { value: "immersive", label: "写作", hint: "全所见即所得创作", icon: Feather },
];

/** 存储里的模式值不可信，逐项校验 */
function readStoredWritingMode(): WritingMode | null {
  try {
    const saved = window.localStorage.getItem(WRITING_STATE_KEY);
    if (saved === "markdown" || saved === "immersive") return saved;
  } catch {
    // 隐私模式
  }
  return null;
}
function readStoredFocusMode(): boolean | null {
  try {
    const saved = window.localStorage.getItem(FOCUS_STATE_KEY);
    if (saved === "1" || saved === "0") return saved === "1";
  } catch {
    // 隐私模式
  }
  return null;
}
/** 目录（写作模式下的设置面板）/ AI 面板的展开状态 */
function readStoredToggle(key: string): boolean | null {
  try {
    const saved = window.localStorage.getItem(key);
    if (saved === "1" || saved === "0") return saved === "1";
  } catch {
    // 隐私模式
  }
  return null;
}
function writeStoredToggle(key: string, value: boolean) {
  try {
    window.localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // 隐私模式忽略
  }
}

export function MarkdownStudio({
  document,
  onSave,
  backHref,
  backLabel = "返回",
  backNavigation = "push",
  onRename,
  onExit,
  ai,
  diffReview,
  contentOverride,
  autoFocusAi = false,
  readOnly = false,
  defaultWritingMode,
  initialTheme,
  defaultFocusMode,
  defaultPanelsHidden = false,
  defaultPanelsOpen = false,
  headerActions,
  overlay,
  onWritingModeChange,
}: MarkdownStudioProps) {
  const aiEnabled = !readOnly && Boolean(ai);
  const router = useRouter();
  const [content, setContent] = useState(document.content);

  const [writingMode, setWritingMode] = useState<WritingMode>(() => {
    // 深链 ?view=immersive 进来时，超长笔记先留在 markdown，避免首帧整篇渲染
    if (defaultWritingMode === "immersive" && document.content.length > IMMERSIVE_MAX_CHARS) {
      return "markdown";
    }
    return defaultWritingMode ?? (readOnly ? "markdown" : "markdown");
  });
  const [focusMode, setFocusMode] = useState<boolean>(defaultFocusMode ?? readOnly);
  const [outlineOpen, setOutlineOpen] = useState(
    () => defaultPanelsOpen || !defaultPanelsHidden
  );
  const [aiOpen, setAiOpen] = useState(
    () => aiEnabled && (defaultPanelsOpen || !defaultPanelsHidden)
  );
  const [aiExpanded, setAiExpanded] = useState(false);
  const { prefs: immersivePrefs, update: updateImmersivePrefs, reset: resetImmersivePrefs } =
    useImmersivePrefs();
  /** 沉浸模式下顶栏默认收起，鼠标移到顶部 / 按 Alt 才浮出 */
  const [headerRevealed, setHeaderRevealed] = useState(false);
  const [typographyOpen, setTypographyOpen] = useState(false);
  const typographyRef = useRef<HTMLDivElement | null>(null);
  const writingModeRef = useRef(writingMode);
  const focusModeRef = useRef(focusMode);
  useEffect(() => {
    writingModeRef.current = writingMode;
    onWritingModeChange?.(writingMode);
  }, [writingMode, onWritingModeChange]);
  useEffect(() => {
    focusModeRef.current = focusMode;
  }, [focusMode]);

  /* ── 编辑器预设套餐（7 套餐：3 场景 + 4 纯色，各绑定主题+背景） ── */
  const {
    preset: studioPreset,
    setPreset: setStudioPreset,
    theme: studioTheme,
    opacity: studioOpacity,
    setOpacity: setStudioOpacity,
    rootStyle,
    bgType,
    bgSrc,
    hasBg,
    canAdjustOpacity,
    opacityMin,
    opacityMax,
    opacityLabel,
  } = useStudioTheme(document.id, initialTheme);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  /* 移动端 Popover 点击外部自动关闭 */
  useEffect(() => {
    if (!popoverOpen) return;
    function onDocClick(e: MouseEvent) {
      if (!popoverRef.current) return;
      if (popoverRef.current.contains(e.target as Node)) return;
      setPopoverOpen(false);
    }
    window.addEventListener("mousedown", onDocClick);
    return () => window.removeEventListener("mousedown", onDocClick);
  }, [popoverOpen]);
  const [panelOrder, setPanelOrder] = useState<PanelKey[]>(
    aiEnabled ? ["outline", "editor", "ai"] : ["outline", "editor"]
  );
  const [draggingKey, setDraggingKey] = useState<PanelKey | null>(null);
  const panelOrderRef = useRef(panelOrder);
  const panelElRefs = useRef<Partial<Record<PanelKey, HTMLElement | null>>>({});
  const firstRectsRef = useRef<Partial<Record<PanelKey, DOMRect | null>>>({});
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(document.title);
  const [showAiUndo, setShowAiUndo] = useState(false);
  const [aiFlash, setAiFlash] = useState(false);
  const [mobileTab, setMobileTab] = useState<"outline" | "doc" | "ai">(
    autoFocusAi ? "ai" : "doc"
  );
  const [quote, setQuote] = useState<string | null>(null);
  const editorRef = useRef<EditorPaneHandle>(null);
  const docTourRef = useRef<ReturnType<typeof driver> | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const aiUndoContentRef = useRef<string | null>(null);

  /** AI 面板归属的笔记：面板据此从服务端取回自己的历史（不依赖 localStorage） */
  const aiThread = useMemo<AiChatThread | undefined>(() => {
    const kind = ai?.context?.kind;
    const refId = ai?.context?.refId;
    // 正向判断才能把 string 收窄成字面量联合（反向排除收窄不了 string）
    if (kind === "note") {
      if (refId) return { surface: kind, refId };
    }
    return undefined;
  }, [ai?.context?.kind, ai?.context?.refId]);

  const contentRef = useRef(document.content);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onSaveRef.current = onSave;
  });

  // 宿主回写正文（提案已由服务端落库）：同步内容但不再触发自动保存
  useEffect(() => {
    if (!contentOverride) return;
    const next = contentOverride.content;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    contentRef.current = next;
    dirtyRef.current = false;
    setContent(next);
    setSaveState("saved");
  }, [contentOverride]);

  useEffect(() => {
    if (!aiEnabled) {
      setAiOpen(false);
      setAiExpanded(false);
      setPanelOrder((prev) => prev.filter((k) => k !== "ai"));
      if (mobileTab === "ai") setMobileTab("doc");
    }
  }, [aiEnabled, mobileTab]);

  // ── 文档工作台小指南：介绍工具栏/目录/AI 三栏与拖拽换位 ──
  // 独立于站外全站引导；进入自动播放一次，顶栏「小指南」可随时重看。
  const buildDocTourDriver = useCallback(() => {
    // 动态组装步骤：只读/无 AI 的工作台跳过"AI 助手"步。进度用 driver 模板占位符自动替换。
    const steps: DriveStep[] = [
      {
        popover: {
          title: "文档工作台小指南 ✍️",
          description:
            "这里是你的文档工作台：顶栏管主题与视图，下方分栏承载 目录 / 正文 / 织宝，三栏位置还能自由调整。几步带你上手。",
          showProgress: true,
          progressText: "{{current}} / {{total}}",
        },
      },
      {
        element: resolveTourElement("[data-tour='studio-toolbar']"),
        popover: {
          title: "工具栏",
          description:
            "返回、标题重命名、主题预设（雨林/雪日/暖云…）与透明度、以及 目录 / 织宝 / 编辑模式 的开关都在这里。",
          side: "bottom",
          align: "start",
          showProgress: true,
          progressText: "{{current}} / {{total}}",
        },
      },
      {
        element: resolveTourElement("[data-tour='studio-outline']"),
        popover: {
          title: "目录栏",
          description:
            "左边是文档目录，点标题可以快速跳到对应章节，长文档导航很方便。",
          side: "right",
          align: "start",
          showProgress: true,
          progressText: "{{current}} / {{total}}",
        },
      },
      {
        element: resolveTourElement("[data-tour='studio-editor']"),
        popover: {
          title: "正文区",
          description:
            "中间这块是文档正文，默认进来是专注阅读；想看对照编辑，点顶栏「编辑模式」切换。",
          side: "top",
          align: "center",
          showProgress: true,
          progressText: "{{current}} / {{total}}",
        },
      },
    ];
    if (aiEnabled) {
      steps.push({
        element: resolveTourElement("[data-tour='studio-ai']"),
        popover: {
          title: "织宝",
          description:
            "右边是织宝，选中文字提问、让它帮你改写文档都在这里，改完还能一键撤销。",
          side: "left",
          align: "start",
          showProgress: true,
          progressText: "{{current}} / {{total}}",
        },
      });
    }
    steps.push({
      element: resolveTourElement("[data-tour='studio-panel-grip']"),
      popover: {
        title: "拖拽换位",
        description:
          "每个模块顶部都有这个小把手，按住它左右拖动，就能把 目录 / 正文 / AI 的顺序自由调换。",
        side: "bottom",
        align: "center",
        showProgress: true,
        progressText: "{{current}} / {{total}}",
      },
    });

    // 文档引导外观跟随文档工作台主题（遮罩 / 弹层 / 高亮）
    // 注意：组件 prop 名为 document，会遮蔽全局，必须用 window.document
    applyDocTourThemeToBody();
    const overlayColor =
      getComputedStyle(window.document.body).getPropertyValue("--tour-doc-bg").trim() || "#000000";
    return driver({
      steps,
      animate: true,
      overlayColor,
      overlayOpacity: 0.72,
      smoothScroll: true,
      allowClose: true,
      disableActiveInteraction: true,
      showButtons: ["next", "previous", "close"],
      showProgress: true,
      nextBtnText: "下一步",
      prevBtnText: "上一步",
      doneBtnText: "完成",
      popoverClass: "tour-popover studio-tour-popover",
      // 点"完成"：真正销毁引导（不能依赖 onDestroyStarted，它会拦截销毁导致按钮无反应）
      onDoneClick: () => {
        docTourRef.current?.destroy();
      },
      onDestroyed: () => {
        clearDocTourThemeFromBody();
        markDocTourSeen();
      },
    });
  }, [aiEnabled]);

  // 自动播放：新建计划流程（?focusAi=1）聚焦 AI 输入，不打断；已看过则不重复打扰。
  useEffect(() => {
    if (autoFocusAi || hasSeenDocTour()) return;
    const t = window.setTimeout(() => {
      docTourRef.current = buildDocTourDriver();
      docTourRef.current.drive();
    }, 700);
    return () => {
      window.clearTimeout(t);
      docTourRef.current?.destroy();
    };
  }, [autoFocusAi, buildDocTourDriver]);

  // 手动重看：顶栏「小指南」入口（无论是否已看过都直接播放）
  const startDocTour = useCallback(() => {
    docTourRef.current?.destroy();
    docTourRef.current = buildDocTourDriver();
    docTourRef.current.drive();
  }, [buildDocTourDriver]);

  const doSave = useCallback(async () => {
    dirtyRef.current = false;
    setSaveState("saving");
    try {
      await onSaveRef.current(contentRef.current);
      setSaveState(dirtyRef.current ? "dirty" : "saved");
    } catch {
      dirtyRef.current = true;
      setSaveState("error");
    }
  }, []);

  const handleChange = useCallback(
    (markdown: string) => {
      contentRef.current = markdown;
      dirtyRef.current = true;
      setContent(markdown);
      setSaveState("dirty");
      setShowAiUndo(false);
      aiUndoContentRef.current = null;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        void doSave();
      }, SAVE_DEBOUNCE_MS);
    },
    [doSave]
  );

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
      if (dirtyRef.current) {
        void onSaveRef.current(contentRef.current).catch(() => {});
      }
    };
  }, []);

  const headings = useMemo(() => extractHeadings(content), [content]);
  /** 沉浸状态条的字数（中文按字、西文按词） */
  const wordCount = useMemo(() => countWords(content), [content]);

  /** 切换写作模式（markdown ↔ immersive）。进入沉浸式整篇渲染前先做两道兜底检查。 */
  const switchWritingMode = useCallback(
    (next: WritingMode) => {
      if (next === writingModeRef.current) return;
      if (next === "immersive" && contentRef.current.length > IMMERSIVE_MAX_CHARS) {
        toast.message("这篇笔记比较长，暂不整篇进入写作模式", {
          description: "已保留 Markdown 对照，阅读与编辑都不受影响。",
        });
        return;
      }
      if (next === "immersive") {
        const reason = findIncompatibleSyntax(contentRef.current);
        if (reason) {
          toast.message(`这篇笔记含${IMMERSIVE_INCOMPATIBLE_LABEL[reason]}，写作模式会改写原文`, {
            description: "已留在 Markdown 对照；这些扩展语法在写作模式里暂不支持。",
          });
          return;
        }
      }
      writingModeRef.current = next;
      setWritingMode(next);
      setTypographyOpen(false);
      setHeaderRevealed(false);
      if (!readOnly) {
        try {
          window.localStorage.setItem(WRITING_STATE_KEY, next);
        } catch {
          // 隐私模式忽略
        }
        // 镜像到 cookie：下次进笔记由服务端直接渲染成这个模式，不先出 Markdown 再切
        writeStudioPrefsCookie({ writing: next });
      }
    },
    [readOnly]
  );

  /** 专注模式：true = 隐藏 AI / 目录 / 顶栏；false = 全部显示。 */
  const toggleFocusMode = useCallback(
    (next?: boolean) => {
      const target = next ?? !focusModeRef.current;
      if (target === focusModeRef.current) return;
      focusModeRef.current = target;
      setFocusMode(target);
      setHeaderRevealed(false);
      if (!readOnly) {
        try {
          window.localStorage.setItem(FOCUS_STATE_KEY, target ? "1" : "0");
        } catch {
          // 隐私模式忽略
        }
        // 镜像到 cookie：专注模式下服务端首帧就不画顶栏，避免「先出现再收起」
        writeStudioPrefsCookie({ focus: target });
      }
    },
    [readOnly]
  );
  /** 目录 / 设置面板展开状态：切换时写入本地，下次进入笔记沿用 */
  const setOutlineOpenPersisted = useCallback(
    (next: boolean) => {
      setOutlineOpen(next);
      if (!readOnly) writeStoredToggle(OUTLINE_OPEN_KEY, next);
    },
    [readOnly]
  );
  /** AI 对话面板展开状态：与目录面板一样按用户上次选择恢复 */
  const setAiOpenPersisted = useCallback(
    (next: boolean) => {
      setAiOpen(next);
      if (!readOnly) writeStoredToggle(AI_OPEN_KEY, next);
    },
    [readOnly]
  );
  // 目录高亮：阅读面板滚动时由 EditorPane 上报当前章节，点击目录时这里先行设置
  const [activeHeadingIndex, setActiveHeadingIndex] = useState<number | null>(null);

  const handleNavigate = useCallback(
    (heading: { text: string }) => {
      editorRef.current?.scrollToHeading(heading.text);
      // 用对象同一性找下标：headings 与 EditorPane 拿到的是同一个数组
      const index = headings.indexOf(heading as (typeof headings)[number]);
      if (index >= 0) setActiveHeadingIndex(index);
      setMobileTab("doc");
    },
    [headings]
  );

  // 框选文字 → 作为引用交给 AI（引用条展示，不塞输入框），并自动打开 AI 侧边栏
  const handleSelectionAction = useCallback((text: string) => {
    if (!aiEnabled) return;
    setQuote(text.length > 600 ? `${text.slice(0, 600)}…` : text);
    setAiOpenPersisted(true);
    setMobileTab("ai");
  }, [aiEnabled, setAiOpenPersisted]);

  // AI 流结束后：拉取最新文档 → 更新内容 → 标记已保存（可撤销）
  const handleAiStreamEnd = useCallback(async (info?: { claimedProposalWithoutTool?: boolean }) => {
    // M3：先通知宿主（note 宿主据此拉 pending 提案，在正文区渲染内联 diff）
    ai?.onStreamEnd?.(info);
    if (!aiEnabled) return;
    if (!ai?.fetchLatest) return;
    try {
      const latest = await ai.fetchLatest();
      // null = 正文没变（上游条件请求命中 304）。这是多数轮次的情况：
      // 直接返回，不碰内容、不存撤销快照、不闪、不触发重渲染。
      if (latest === null) return;
      if (typeof latest !== "string" || latest.length === 0) return;
      // 拿到 200 也要再比一次内容。ETag 用的是 updatedAt，而 PATCH 会无条件 bump 它：
      // 写入的正文一字未变时（自动保存把同样的内容再写一遍、或只改了标题这类元数据）
      // etag 照样变、服务端照样回 200，但屏幕上其实什么都没变。
      // 少了这一比，「只是查了下知识库却弹 AI 已更新」会从这条路重新回来。
      if (latest === contentRef.current) return;
      aiUndoContentRef.current = contentRef.current;
      contentRef.current = latest;
      setContent(latest);
      dirtyRef.current = false;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      setSaveState("saved");
      setShowAiUndo(true);
      setAiFlash(true);
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => setAiFlash(false), 1800);
    } catch {
      // 拉取失败不阻塞对话
    }
  }, [ai, aiEnabled]);

  const handleAiUndo = useCallback(() => {
    if (aiUndoContentRef.current === null) return;
    contentRef.current = aiUndoContentRef.current;
    setContent(aiUndoContentRef.current);
    aiUndoContentRef.current = null;
    dirtyRef.current = true;
    setSaveState("dirty");
    setShowAiUndo(false);
  }, []);

  /* ── 写作模式 / 专注模式：记住上次选择 + 快捷键 + 专注态行为 ──────── */

  // 记住上次选择（深链 ?writing=immersive / ?focus=1 或宿主指定时优先）
  useEffect(() => {
    if (defaultWritingMode || readOnly) return;
    const stored = readStoredWritingMode();
    if (!stored) return;
    if (
      stored === "immersive" &&
      (contentRef.current.length > IMMERSIVE_MAX_CHARS ||
        findIncompatibleSyntax(contentRef.current))
    ) {
      return;
    }
    switchWritingMode(stored);
  }, [defaultWritingMode, readOnly, switchWritingMode]);

  useEffect(() => {
    if (defaultFocusMode !== undefined || readOnly) return;
    const stored = readStoredFocusMode();
    if (stored === null) return;
    toggleFocusMode(stored);
  }, [defaultFocusMode, readOnly, toggleFocusMode]);

  // 目录（设置）/ AI 面板：沿用上次展开状态；新建笔记按宿主指定强制展开/收起
  useLayoutEffect(() => {
    if (defaultPanelsHidden || defaultPanelsOpen || readOnly) return;
    const stored = readStoredToggle(OUTLINE_OPEN_KEY);
    if (stored !== null) setOutlineOpen(stored);
  }, [defaultPanelsHidden, defaultPanelsOpen, readOnly]);

  useLayoutEffect(() => {
    if (defaultPanelsHidden || defaultPanelsOpen || readOnly || !aiEnabled) return;
    const stored = readStoredToggle(AI_OPEN_KEY);
    if (stored !== null) setAiOpen(stored);
  }, [defaultPanelsHidden, defaultPanelsOpen, readOnly, aiEnabled]);

  // Alt + 1/2 切换写作模式（Markdown / 写作），Alt + 3 切换专注模式。
  // 同时支持 Ctrl/⌘ 但浏览器保留给标签页，实际生效的是 Alt。
  useEffect(() => {
    if (readOnly) return;
    function onKeyDown(event: KeyboardEvent) {
      const alt = event.altKey;
      const meta = event.ctrlKey || event.metaKey;
      if (!alt && !meta) return;
      if (alt && meta) return;
      const key = alt ? event.key : null;
      if (!key) return;
      if (key === "1") {
        event.preventDefault();
        switchWritingMode("markdown");
      } else if (key === "2") {
        event.preventDefault();
        switchWritingMode("immersive");
      } else if (key === "3" || key === "f" || key === "F") {
        event.preventDefault();
        toggleFocusMode();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [readOnly, switchWritingMode, toggleFocusMode]);

  // AI 提案进来时先切回 Markdown 模式（diff 需要左右两栏），审阅结束后回到原写作模式
  const preDiffWritingModeRef = useRef<WritingMode | null>(null);
  useEffect(() => {
    if (diffReview) {
      if (writingModeRef.current === "immersive") {
        preDiffWritingModeRef.current = "immersive";
        switchWritingMode("markdown");
      }
      // diff 期间强制关闭专注模式（diff 弹条在顶栏）
      if (focusModeRef.current) toggleFocusMode(false);
      return;
    }
    const back = preDiffWritingModeRef.current;
    if (back) {
      preDiffWritingModeRef.current = null;
      const stillSafe =
        (back !== "immersive" ||
          (contentRef.current.length <= IMMERSIVE_MAX_CHARS &&
            !findIncompatibleSyntax(contentRef.current))) &&
        !focusModeRef.current;
      if (stillSafe) switchWritingMode(back);
    }
    // 审阅结束后回到之前的专注状态（仅当宿主没有显式指定）
  }, [diffReview, switchWritingMode, toggleFocusMode]);

  // 专注态 ESC 退出专注。capture 阶段拦截并 preventDefault，
  // 宿主的「ESC 回笔记库」会检查 defaultPrevented 而不误触。
  useEffect(() => {
    if (!focusMode) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      if (typographyOpen) {
        setTypographyOpen(false);
        return;
      }
      toggleFocusMode(false);
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [focusMode, toggleFocusMode, typographyOpen]);

  // 专注态顶栏自动收起：鼠标靠近顶部或按 Alt 才浮出
  useEffect(() => {
    if (!focusMode) {
      setHeaderRevealed(false);
      return;
    }
    function onPointerMove(event: PointerEvent) {
      setHeaderRevealed(event.clientY <= 64);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Alt" || event.repeat) return;
      setHeaderRevealed((v) => !v);
    }
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [focusMode]);

  // 排版设置弹层：点外部关闭
  useEffect(() => {
    if (!typographyOpen) return;
    function onPointerDown(event: MouseEvent) {
      if (!typographyRef.current || typographyRef.current.contains(event.target as Node)) return;
      setTypographyOpen(false);
    }
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [typographyOpen]);

  // 返回：有未保存改动 → 直接保存后离开；后台触发一次性退出动作（如重新拆分任务），不阻塞跳转。
  // 注意不能用 dirtyRef 判断：AI 改文档时服务端已落库、dirtyRef 为 false，但文档确实变了。
  const handleBack = useCallback(async () => {
    const changed = contentRef.current !== document.content;
    if (changed && dirtyRef.current) await doSave();
    if (changed && onExit) {
      // 后台拆分，不阻塞返回；拆分中抽屉会显示"任务刷新中"
      void onExit().catch(() => {});
    }
    if (backNavigation === "replace") {
      router.replace(backHref);
      return;
    }
    router.push(backHref);
  }, [doSave, onExit, backHref, backNavigation, router, document.content]);

  // 导出当前文档为 .md 文件（始终用最新内容，含未保存改动）
  // 注意：组件 prop 名为 document，会遮蔽全局 document，这里必须用 window.document
  function exportMarkdown() {
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement("a");
    link.href = url;
    const base = document.title.trim() || "未命名文档";
    link.download = `${base.replace(/[\\/:*?"<>|]/g, "_")}.md`;
    window.document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  // 三栏拖拽排序（pointer 事件，丝滑无卡顿）
  function startPanelDrag(e: ReactPointerEvent, key: PanelKey) {
    e.preventDefault();
    setDraggingKey(key);
    let lastX = e.clientX;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - lastX;
      if (Math.abs(dx) < 90) return;
      lastX = ev.clientX;
      const idx = panelOrderRef.current.indexOf(key);
      const targetIdx = dx > 0 ? idx + 1 : idx - 1;
      if (targetIdx < 0 || targetIdx >= panelOrderRef.current.length) return;
      // 记录交换前位置（FLIP first）
      for (const k of panelOrderRef.current) {
        firstRectsRef.current[k] = panelElRefs.current[k]?.getBoundingClientRect() ?? null;
      }
      const next = [...panelOrderRef.current];
      [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
      panelOrderRef.current = next;
      setPanelOrder(next);
    };
    const onUp = () => {
      setDraggingKey(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  // 面板重排后 FLIP 过渡：从旧位置平滑滑到新位置
  useLayoutEffect(() => {
    const flipped: HTMLElement[] = [];
    for (const k of panelOrder) {
      const el = panelElRefs.current[k];
      const first = firstRectsRef.current[k];
      if (!el || !first) continue;
      const dx = first.left - el.getBoundingClientRect().left;
      if (Math.abs(dx) < 0.5) continue;
      el.style.transition = "none";
      el.style.transform = `translateX(${dx}px)`;
      flipped.push(el);
    }
    firstRectsRef.current = {};
    // 没有真的换位（比如首次挂载）就直接返回：否则这里会把面板上
    // React 设置的 transition（宽度补间 / 写作模式的 none）覆盖成 transform，
    // 导致展开面板时宽度瞬间到位、正文才慢慢让位。
    if (flipped.length === 0) return;
    const raf1 = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        for (const el of flipped) {
          el.style.transition = "transform 300ms ease-out";
          el.style.transform = "";
        }
      });
    });
    return () => cancelAnimationFrame(raf1);
  }, [panelOrder]);

  const startRename = useCallback(() => {
    if (readOnly || !onRename) return;
    setRenameValue(document.title);
    setRenaming(true);
  }, [document.title, onRename, readOnly]);

  const commitRename = useCallback(async () => {
    const next = renameValue.trim();
    if (!next || next === document.title) {
      setRenaming(false);
      return;
    }
    try {
      await onRename?.(next);
      setRenaming(false);
    } catch {
      // 重命名失败保持编辑状态，由父层提示
    }
  }, [renameValue, document.title, onRename]);

  // Ctrl/Cmd+S 立即保存
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void doSave();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [doSave]);

  return (
    <div
      data-preset={studioPreset}
      suppressHydrationWarning
      className={`studio-root studio-theme-${studioTheme} relative flex h-full flex-col`}
      style={rootStyle}
    >
      {/* 背景图层（z-0）：根据当前 preset 的 bgType/bgSrc 只显示对应那一张 */}
      {bgType === "video" && bgSrc ? (
        <video
          className="studio-bg-video"
          src={bgSrc}
          autoPlay
          loop
          muted
          playsInline
          aria-hidden
        />
      ) : bgType === "image" ? (
        <div className="studio-bg-layer" aria-hidden />
      ) : null}
      {/* 面板遮罩层（z-1）：统一保证文字可读 */}
      <div className="studio-surface-mask" aria-hidden />
      {/* 顶栏独立保护（z-2）：14 高度的毛玻璃，避免顶栏文字和背景打架
          专注模式下顶栏是浮层，正文不应有这条"顶部横条"，隐藏掉 */}
      {!focusMode && <div className="studio-header-mask" aria-hidden />}

      {/* 专注态顶栏收起后的唤出入口：鼠标贴顶自动浮出，触屏点这个小胶囊。
          写作模式不要这条横条 / 下拉图标（7 个主题一致），Markdown 专注态保持原样 */}
      {focusMode && writingMode !== "immersive" && (
        <button
          type="button"
          onClick={() => setHeaderRevealed((v) => !v)}
          aria-label="显示工具栏"
          className={`absolute left-1/2 top-0 z-40 -translate-x-1/2 rounded-b-full border border-t-0 border-foreground/10 bg-background/40 px-4 py-1 text-[10px] text-muted-foreground/60 backdrop-blur transition-all duration-300 hover:text-foreground ${
            headerRevealed ? "pointer-events-none opacity-0" : "opacity-100"
          }`}
        >
          <CaretDown className="size-3" />
        </button>
      )}

      {/* 顶栏：返回 + 标题 + （桌面=主题胶囊+模式组合）/（移动=模式+Sliders Popover）+ 保存状态 */}
      {/* 专注态改为浮层：不占正文高度，默认收起，鼠标贴顶 / Alt 唤出 */}
      <header
        data-tour="studio-toolbar"
        className={
          focusMode
            ? `studio-header absolute inset-x-0 top-0 z-30 flex h-14 items-center gap-3 border-b border-foreground/8 bg-background/70 px-3 text-foreground backdrop-blur-md transition-transform duration-300 ease-out sm:px-4 ${
                headerRevealed ? "translate-y-0" : "-translate-y-full"
              }`
            : "studio-header relative z-30 flex h-14 shrink-0 items-center gap-3 border-b border-foreground/8 px-3 text-foreground sm:px-4"
        }
      >
        <button
          type="button"
          onClick={() => void handleBack()}
          className="group inline-flex shrink-0 items-center gap-1.5 rounded-full border-2 border-primary-foreground bg-primary px-3.5 py-1.5 text-xs font-bold text-primary-foreground shadow-[0_0_0_0_var(--primary-foreground,#051612)] transition-all duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] hover:-translate-y-1 hover:translate-x-[-2px] hover:shadow-[4px_6px_0_0_var(--primary-foreground,#051612)] active:translate-y-0.5 active:translate-x-[1px] active:shadow-[0_0_0_0_var(--primary-foreground,#051612)]"
        >
          <CaretLeft className="size-4 transition-transform group-hover:-translate-x-0.5" weight="bold" />
          {backLabel}
        </button>
        <div className="h-4 w-px shrink-0 bg-foreground/10" />
        <div className="min-w-0 flex-1">
          {renaming ? (
            <input
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void commitRename();
                if (e.key === "Escape") setRenaming(false);
              }}
              onBlur={() => void commitRename()}
              className="w-full max-w-md border-b-2 border-primary bg-transparent pb-0.5 text-sm font-semibold leading-tight text-foreground outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={startRename}
              disabled={!onRename}
              className="group flex max-w-full items-center gap-1.5 text-left text-foreground"
            >
              <span className="truncate text-sm font-semibold leading-tight text-foreground">
                {document.title}
              </span>
              {onRename && (
                <PencilSimple className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
              )}
            </button>
          )}
        </div>
        {!readOnly && showAiUndo && (
          <button
            type="button"
            onClick={handleAiUndo}
            className="flex shrink-0 items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary/20"
          >
            <ArrowCounterClockwise className="size-3.5" weight="fill" />
            AI 已更新 · 撤销
          </button>
        )}

        {/* 桌面端：顶栏中央胶囊 —— 预设套餐组 + 写作模式 + 专注模式 + 目录/AI */}
        <div className="absolute left-1/2 hidden -translate-x-1/2 items-center gap-2 md:flex">
          <StudioPresetToolGroup
            preset={studioPreset}
            onPreset={setStudioPreset}
            currentBackground={bgSrc}
            opacity={studioOpacity}
            onOpacity={setStudioOpacity}
            hasBg={hasBg}
            canAdjustOpacity={canAdjustOpacity}
            opacityMin={opacityMin}
            opacityMax={opacityMax}
            opacityLabel={opacityLabel}
          />
          {!readOnly && (
            <>
              <div className="flex items-center gap-0.5 rounded-full bg-foreground/[0.04] p-0.5">
                {WRITING_OPTIONS.map((option, index) => {
                  const Icon = option.icon;
                  const active = writingMode === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => switchWritingMode(option.value)}
                      title={`${option.hint}（Alt + ${index + 1}）`}
                      className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-all duration-200 ${
                        active
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground"
                      }`}
                    >
                      <Icon className="size-3.5" />
                      {option.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => toggleFocusMode()}
                title={`专注模式（Alt + 3）`}
                className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-all duration-200 ${
                  focusMode
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground"
                }`}
              >
                <BookOpen className="size-3.5" />
                {focusMode ? "专注" : "专注"}
              </button>
            </>
          )}
          {!focusMode && (
            <div className="flex items-center gap-0.5 rounded-full bg-foreground/[0.04] p-0.5">
              <button
                type="button"
                onClick={() => setOutlineOpenPersisted(!outlineOpen)}
                title={writingMode === "immersive" ? "写作设置" : "目录"}
                className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-all duration-200 ${
                  outlineOpen ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground"
                }`}
              >
                {writingMode === "immersive" ? (
                  <Sliders className="size-3.5" />
                ) : (
                  <List className="size-3.5" />
                )}
                {writingMode === "immersive" ? "设置" : "目录"}
              </button>
              {aiEnabled && (
                <button
                  type="button"
                  onClick={() => setAiOpenPersisted(!aiOpen)}
                  className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-all duration-200 ${
                    aiOpen ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground"
                  }`}
                >
                  <ChatCircleText className="size-3.5" />
                  AI
                </button>
              )}
            </div>
          )}
        </div>

        {/* 移动端：顶栏右侧 Sliders Popover 承载主题工具组 */}
        <div className="relative md:hidden" ref={popoverRef}>
          <button
            type="button"
            onClick={() => setPopoverOpen((v) => !v)}
            className="flex shrink-0 items-center gap-1 rounded-lg border border-foreground/10 bg-foreground/[0.04] px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground"
          >
            <Sliders className="size-4" />
          </button>
          {popoverOpen && (
            <div className="absolute right-0 top-12 z-40 w-[26rem] max-w-[calc(100vw-2rem)] rounded-xl border border-foreground/12 bg-background/90 p-3 shadow-2xl backdrop-blur-lg">
              {!readOnly && (
                <div className="mb-3">
                  <div className="mb-1.5 px-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/60">
                    写作模式
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {WRITING_OPTIONS.map((option) => {
                      const Icon = option.icon;
                      const active = writingMode === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => {
                            switchWritingMode(option.value);
                            setPopoverOpen(false);
                          }}
                          className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11px] transition-colors ${
                            active
                              ? "bg-primary text-primary-foreground"
                              : "text-foreground hover:bg-foreground/[0.06]"
                          }`}
                        >
                          <Icon className="size-3.5" />
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      toggleFocusMode();
                      setPopoverOpen(false);
                    }}
                    className={`mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11px] transition-colors ${
                      focusMode
                        ? "bg-primary text-primary-foreground"
                        : "text-foreground hover:bg-foreground/[0.06]"
                    }`}
                  >
                    <BookOpen className="size-3.5" />
                    {focusMode ? "退出专注" : "专注模式"}
                  </button>
                </div>
              )}
              <StudioPresetToolGroup
                stacked
                preset={studioPreset}
                onPreset={setStudioPreset}
                currentBackground={bgSrc}
                opacity={studioOpacity}
                onOpacity={setStudioOpacity}
                hasBg={hasBg}
                canAdjustOpacity={canAdjustOpacity}
                opacityMin={opacityMin}
                opacityMax={opacityMax}
                opacityLabel={opacityLabel}
              />
            </div>
          )}
        </div>

        {headerActions}

        <button
          type="button"
          onClick={startDocTour}
          className="hidden shrink-0 items-center gap-1.5 rounded-lg border border-foreground/10 bg-foreground/[0.04] px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground sm:flex"
        >
          <Sparkle className="size-3.5" />
          小指南
        </button>
        {!readOnly && (
          <button
            type="button"
            onClick={exportMarkdown}
            className="hidden shrink-0 items-center gap-1.5 rounded-lg border border-foreground/10 bg-foreground/[0.04] px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground sm:flex"
          >
            <DownloadSimple className="size-3.5" />
            导出
          </button>
        )}
        {!readOnly && <SaveIndicator state={saveState} />}
      </header>

      {/* 移动端 Tab 切换（桌面端隐藏；专注模式和沉浸式写作没有目录/AI 可切） */}
      {!focusMode && writingMode === "markdown" && (
        <div className="flex shrink-0 border-b border-foreground/8 md:hidden">
        {(
          aiEnabled
            ? [
                { key: "outline", label: "目录" },
                { key: "doc", label: "文档" },
                { key: "ai", label: "AI" },
              ]
            : [
                { key: "outline", label: "目录" },
                { key: "doc", label: "文档" },
              ]
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setMobileTab(tab.key as "outline" | "doc" | "ai")}
            className={`flex-1 py-2 text-xs font-medium transition-colors ${
              mobileTab === tab.key
                ? "bg-primary/12 text-primary"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {tab.label}
          </button>
        ))}
        </div>
      )}

      {/* 三栏主体（可拖拽排序；移动端按 Tab 切换显示）
          专注模式下 header 变成 absolute 不占 flex 空间，正文的顶部让位放在 EditorPane 里做，
          这样正文底色能一直铺到视口顶部，不会留下一条异色横条 */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {panelOrder.map((key) => {
          if (key === "outline") {
            // 专注模式下整个左栏（目录 / 排版设置）都隐藏
            if (focusMode) return null;
            // Markdown 模式显示目录面板；沉浸式写作显示排版设置面板
            const immersiveWriting = writingMode === "immersive";
            return (
              <div
                key={key}
                data-tour="studio-outline"
                ref={(el) => {
                  panelElRefs.current["outline"] = el;
                }}
                className={`studio-panel relative shrink-0 overflow-hidden ${
                  // 写作模式的设置栏是浮层：宽度与正文让位必须同帧切换，
                  // 否则会看到「面板先压住正文、正文再缩回去」
                  immersiveWriting ? "" : "transition-[width] duration-300 ease-out"
                } ${
                  outlineOpen
                    ? "md:w-56"
                    : "md:w-0"
                } ${
                  // 写作模式：设置栏是浮层，覆盖在正文两侧，不挤压正文宽度
                  immersiveWriting ? "md:absolute md:inset-y-0 md:left-0 md:z-30 md:shadow-2xl" : ""
                } ${mobileTab === "outline" ? "flex w-full" : "hidden"} md:flex relative z-10`}
              >
                {!immersiveWriting && (
                  <PanelGrip onPointerDown={(e) => startPanelDrag(e, "outline")} />
                )}
                <div className="flex h-full w-full md:w-56">
                  {immersiveWriting ? (
                    <ImmersiveSidebar
                      wordCount={wordCount}
                      saveState={saveState}
                      prefs={immersivePrefs}
                      onChange={updateImmersivePrefs}
                      onReset={resetImmersivePrefs}
                    />
                  ) : (
                    <OutlinePanel
                      headings={headings}
                      onNavigate={handleNavigate}
                      activeIndex={activeHeadingIndex}
                    />
                  )}
                </div>
              </div>
            );
          }
          if (key === "editor") {
            return (
              <main
                key={key}
                data-tour="studio-editor"
                ref={(el) => {
                  panelElRefs.current["editor"] = el;
                }}
                className={`${
                  // 写作模式：整块是「书桌」底色，正文以居中的一页纸呈现
                  writingMode === "immersive" ? "studio-desk" : "studio-canvas"
                } relative min-w-0 flex-1 overflow-hidden md:block ${
                  mobileTab === "doc" || focusMode || writingMode === "immersive" ? "block" : "hidden"
                } ${focusMode ? "cursor-default studio-focus-readonly" : ""} ${
                  aiFlash ? "studio-ai-flash" : ""
                } relative z-10`}
                style={
                  writingMode === "immersive"
                    ? ({
                        // 设置栏 / AI 栏在写作模式里都是浮层：正文区把两侧宽度都让出来，
                        // 于正文落在两者之间。展开 AI 时右侧仍留一小条底色，
                        // 正文整体左移、盖掉原来左侧的一截底色
                        "--studio-inset-left": !focusMode && outlineOpen ? "14rem" : "0px",
                        "--studio-inset-right":
                          !focusMode && aiOpen
                            ? `${aiExpanded ? AI_PANEL_EXPANDED_WIDTH : AI_PANEL_WIDTH}px`
                            : "0px",
                      } as CSSProperties)
                    : undefined
                }
              >
                {writingMode === "markdown" && !focusMode && (
                  <PanelGrip onPointerDown={(e) => startPanelDrag(e, "editor")} />
                )}
                <EditorPane
                  ref={editorRef}
                  value={content}
                  writingMode={writingMode}
                  focusMode={focusMode}
                  onChange={handleChange}
                  onSelectionAction={handleSelectionAction}
                  readOnly={readOnly}
                  selectionActionEnabled={aiEnabled}
                  immersivePrefs={immersivePrefs}
                  headings={headings}
                  onActiveHeadingIndexChange={setActiveHeadingIndex}
                  scrollMemoryKey={document.id}
                  diff={diffReview}
                />
                {/* 专注模式 + markdown：左侧细刻度目录，悬停展开完整目录 */}
                {focusMode && writingMode === "markdown" && headings.length > 0 && (
                  <FocusOutline
                    headings={headings}
                    activeIndex={activeHeadingIndex}
                    onNavigate={handleNavigate}
                  />
                )}
              </main>
            );
          }
          if (key === "ai") {
            // 专注模式自动隐藏 AI 面板
            if (focusMode) return null;
            return (
              <div
                key={key}
                data-tour="studio-ai"
                ref={(el) => {
                  panelElRefs.current["ai"] = el;
                }}
                className={`studio-panel relative shrink-0 overflow-hidden ${
                  // 写作模式：AI 面板也是浮层，覆盖在正文右侧
                  writingMode === "immersive"
                    ? "md:absolute md:inset-y-0 md:right-0 md:z-30 md:shadow-2xl"
                    : ""
                } ${mobileTab === "ai" ? "flex w-full" : "hidden"} md:flex relative z-10`}
                style={{
                  width: aiOpen ? (aiExpanded ? AI_PANEL_EXPANDED_WIDTH : AI_PANEL_WIDTH) : 0,
                  // 写作模式浮层同上：宽度不补间，和正文让位在同一帧完成
                  transition: writingMode === "immersive" ? "none" : "width 300ms ease-out",
                }}
              >
              {writingMode === "markdown" && (
                <PanelGrip onPointerDown={(e) => startPanelDrag(e, "ai")} />
              )}
              <div className="flex h-full w-full">
                <DiagramImportProvider value={ai?.onImportDiagram ?? null}>
                  <AiChatPanel
                    context={ai?.context}
                    onStreamEnd={handleAiStreamEnd}
                    quote={quote}
                    onClearQuote={() => setQuote(null)}
                    thread={aiThread}
                    aiExpanded={aiExpanded}
                    onToggleAiExpanded={() => setAiExpanded((v) => !v)}
                    autoFocus={autoFocusAi}
                    starterPrompt={autoFocusAi ? "帮我起个头写这篇笔记，我想写的是：" : undefined}
                    plainText={writingMode === "immersive"}
                  />
                </DiagramImportProvider>
              </div>
            </div>
          );
          }
        })}
      </div>
      {overlay}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────
   Studio 预设套餐工具组：圆润下拉框，7 套餐 + 透明度
   stacked: false（桌面）| true（移动 Popover）
   ──────────────────────────────────────────────────────────────────────── */

interface PresetToolGroupProps {
  stacked?: boolean;
  preset: StudioPreset;
  onPreset: (p: StudioPreset) => void;
  /** 当前主题正在使用的背景图：画廊预览与真实背景保持一致 */
  currentBackground: string | null;
  opacity: number;
  onOpacity: (n: number) => void;
  hasBg: boolean;
  canAdjustOpacity: boolean;
  opacityMin: number;
  opacityMax: number;
  opacityLabel: string;
}

const PRESET_OPTIONS: {
  value: StudioPreset;
  label: string;
  icon: React.ComponentType<{ className?: string; weight?: IconWeight }>;
  group: "scene" | "pure";
}[] = [
  { value: "dark-rain", label: "雨林", icon: TreeEvergreen, group: "scene" },
  { value: "light-snow", label: "雪日", icon: Snowflake, group: "scene" },
  { value: "khaki-cloud", label: "暖云", icon: CloudSun, group: "scene" },
  { value: "dark-pure", label: "暗色", icon: Moon, group: "pure" },
  { value: "light-pure", label: "亮色", icon: Sun, group: "pure" },
  { value: "khaki-pure", label: "卡其", icon: CloudSun, group: "pure" },
  { value: "matcha-pure", label: "抹茶", icon: Leaf, group: "pure" },
];

/** 场景组背景图：优先展示当前主题正在使用的那张，其余场景用各自首张 */
function buildSceneGalleryItems(currentPreset: StudioPreset, currentBackground: string | null): GalleryItem[] {
  return [
    {
      image:
        currentPreset === "dark-rain" && currentBackground
          ? currentBackground
          : SCENE_BACKGROUNDS.rain[0],
      label: "雨林",
      value: "dark-rain",
    },
    {
      image:
        currentPreset === "light-snow" && currentBackground
          ? currentBackground
          : SCENE_BACKGROUNDS.snow[0],
      label: "雪日",
      value: "light-snow",
    },
    {
      image:
        currentPreset === "khaki-cloud" && currentBackground
          ? currentBackground
          : SCENE_BACKGROUNDS.cloud[0],
      label: "暖云",
      value: "khaki-cloud",
    },
  ];
}

function StudioPresetToolGroup({
  stacked = false,
  preset,
  onPreset,
  currentBackground,
  opacity,
  onOpacity,
  hasBg,
  canAdjustOpacity,
  opacityMin,
  opacityMax,
  opacityLabel,
}: PresetToolGroupProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (!containerRef.current) return;
      if (!containerRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  const currentOption = PRESET_OPTIONS.find((o) => o.value === preset);
  const CurrentIcon = currentOption?.icon ?? CloudSun;

  const sceneOptions = PRESET_OPTIONS.filter((o) => o.group === "scene");
  const pureOptions = PRESET_OPTIONS.filter((o) => o.group === "pure");
  const sceneGalleryItems = useMemo(
    () => buildSceneGalleryItems(preset, currentBackground),
    [preset, currentBackground]
  );

  const dropdown = (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-[30px] items-center gap-1.5 rounded-full bg-foreground/[0.06] px-3 text-[12px] font-medium leading-none text-foreground transition-all hover:bg-foreground/[0.10]"
      >
        <CurrentIcon className="size-3.5" />
        <span>{currentOption?.label ?? "选择主题"}</span>
        <CaretDown className={`size-3 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          className={`absolute z-50 w-[400px] rounded-xl border border-foreground/12 bg-background/95 p-2.5 shadow-2xl backdrop-blur-xl ${
            stacked ? "left-0 top-full mt-2" : "left-0 top-full mt-2"
          }`}
        >
          {/* 场景组：手风琴画廊 */}
          <div className="mb-1.5 px-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/60">
            场景
          </div>
          <AccordionGallery
            items={sceneGalleryItems}
            activeIndex={sceneOptions.findIndex((o) => o.value === preset)}
            trigger="hover"
            height={140}
            expandRatio={0.5}
            gap={6}
            radius={10}
            tilt={5}
            // 选中任一场景主题时，其余两张预览图保持原亮度，不压暗
            dimInactive={false}
            onSelect={(_i, item) => {
              onPreset(item.value as StudioPreset);
              setOpen(false);
            }}
          />

          {/* 纯色组 */}
          <div className="mt-2.5 mb-1.5 px-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/60">
            纯色
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {pureOptions.map((o) => {
              const Icon = o.icon;
              const active = preset === o.value;
              return (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => {
                    onPreset(o.value);
                    setOpen(false);
                  }}
                  className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11px] transition-colors ${
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-foreground hover:bg-foreground/[0.06]"
                  }`}
                >
                  <Icon className="size-3 shrink-0" />
                  <span className="truncate">{o.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );

  if (stacked) {
    return (
      <div className="flex flex-col gap-3">
        {dropdown}

        {/* 透明度（纯色套餐不显示，固定透明度完全隐藏） */}
        {hasBg && canAdjustOpacity && (
          <div className="flex flex-col gap-1.5">
            <div className="text-[11px] font-medium text-muted-foreground">
              {opacityLabel}
            </div>
            <StudioOpacityRange
              value={opacity}
              onChange={onOpacity}
              min={opacityMin}
              max={opacityMax}
              label={opacityLabel}
            />
          </div>
        )}
      </div>
    );
  }

  // 桌面端：下拉框 + 透明度
  return (
    <div className="flex items-center gap-2">
      {dropdown}

      {/* 透明度（纯色/固定透明度套餐不显示） */}
      {hasBg && canAdjustOpacity && (
        <StudioOpacityRange
          value={opacity}
          onChange={onOpacity}
          min={opacityMin}
          max={opacityMax}
          label={opacityLabel}
        />
      )}
    </div>
  );
}

/**
 * 透明度滑条：通过 style["--val"] 把当前值喂给 CSS 的渐变分段
 * 语义：opacity% = 面板透出背景的比例（100=全透）
 * 视觉上从 0% 到 100% 填充，实际值范围由 min/max 决定
 */
function StudioOpacityRange({
  value,
  onChange,
  min = 0,
  max = 100,
  label = "透明度",
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  label?: string;
}) {
  // 视觉填充：将 [min,max] 映射到 [0%,100%]
  const fillPercent = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <input
            type="range"
            min={min}
            max={max}
            step={1}
            value={value}
            onChange={(e) => onChange(Number(e.target.value))}
            className="studio-opacity-range"
            style={{ "--val": `${fillPercent}%` } as CSSVarStyle}
            aria-label={label}
          />
        }
      />
      <TooltipContent side="top" className="text-xs font-medium">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function PanelGrip({ onPointerDown }: { onPointerDown: (e: ReactPointerEvent) => void }) {
  return (
    <div
      data-tour="studio-panel-grip"
      onPointerDown={onPointerDown}
      className="absolute left-1/2 top-1 z-20 flex h-6 -translate-x-1/2 cursor-grab items-center justify-center rounded-md border border-foreground/15 bg-background/90 px-1.5 text-muted-foreground shadow-lg backdrop-blur transition-colors hover:text-foreground active:cursor-grabbing"
    >
      <DotsSixVertical className="size-4" />
    </div>
  );
}

function SaveIndicator({ state }: { state: SaveState }) {
  if (state === "saving") {
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
        <Spinner className="size-3.5 animate-spin" />
        保存中…
      </span>
    );
  }
  if (state === "dirty") {
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-amber-300/90">
        <span className="size-1.5 rounded-full bg-amber-300/90" />
        未保存
      </span>
    );
  }
  if (state === "error") {
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-amber-400">
        <WarningCircle className="size-3.5" weight="fill" />
        保存失败
      </span>
    );
  }
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
      <CheckCircle className="size-3.5 text-muted-foreground" weight="fill" />
      已保存
    </span>
  );
}

/* ────────────────────────────────────────────────────────────────────────
   沉浸式写作左栏（替代目录面板）：字数 / 保存状态 / 排版设置 / 退出沉浸
   ──────────────────────────────────────────────────────────────────────── */

function ImmersiveSidebar({
  wordCount,
  saveState,
  prefs,
  onChange,
  onReset,
}: {
  wordCount: number;
  saveState: SaveState;
  prefs: ImmersivePrefs;
  onChange: (patch: Partial<ImmersivePrefs>) => void;
  onReset: () => void;
}) {
  return (
    <div className="flex h-full w-full flex-col border-r border-foreground/8">
      {/* 顶栏 */}
      <div className="flex items-center justify-between border-b border-foreground/8 px-3 py-2">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <Feather className="size-3.5" />
          写作设置
        </div>
        <SaveIndicator state={saveState} />
      </div>

      {/* 字数 / 基本状态 */}
      <div className="border-b border-foreground/8 px-3 py-2.5">
        <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground/50">
          字数
        </div>
        <div className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
          {wordCount.toLocaleString()}
        </div>
      </div>

      {/* 排版设置 */}
      <div className="flex-1 overflow-y-auto px-3 py-3">
        <ImmersiveTypographyPanel
          prefs={prefs}
          onChange={onChange}
          onReset={onReset}
          inline
        />
      </div>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────
   沉浸模式排版面板：字体 / 字号 / 行高 / 栏宽 / 打字机
   挂在右下状态条上方，所有改动即时生效（CSS 变量驱动，不重建编辑器）
   ──────────────────────────────────────────────────────────────────────── */

function ImmersiveTypographyPanel({
  prefs,
  onChange,
  onReset,
  inline = false,
}: {
  prefs: ImmersivePrefs;
  onChange: (patch: Partial<ImmersivePrefs>) => void;
  onReset: () => void;
  /** inline = 嵌在左栏里，非浮层 */
  inline?: boolean;
}) {
  return (
    <div
      className={
        inline
          ? "flex flex-col gap-2"
          : "absolute bottom-full right-0 z-30 mb-2 w-64 rounded-xl border border-foreground/12 bg-background/95 p-3 shadow-2xl backdrop-blur-xl"
      }
    >
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground/60">
          {inline ? "排版" : "排版"}
        </span>
        <button
          type="button"
          onClick={onReset}
          className="text-[10px] text-muted-foreground/70 transition-colors hover:text-foreground"
        >
          恢复默认
        </button>
      </div>

      {/* 字体 */}
      <div className="mb-2.5 grid grid-cols-2 gap-1.5">
        {(
          [
            { value: "serif", label: "书卷" },
            { value: "sans", label: "无衬线" },
          ] as const
        ).map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange({ font: option.value })}
            className={`rounded-lg px-2 py-1.5 text-[11px] transition-colors ${
              prefs.font === option.value
                ? "bg-primary text-primary-foreground"
                : "text-foreground hover:bg-foreground/[0.06]"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      <PrefRange
        label="字号"
        value={prefs.fontSize}
        suffix="px"
        {...IMMERSIVE_LIMITS.fontSize}
        onChange={(n) => onChange({ fontSize: n })}
      />
      <PrefRange
        label="行高"
        value={prefs.lineHeight}
        {...IMMERSIVE_LIMITS.lineHeight}
        onChange={(n) => onChange({ lineHeight: n })}
      />
      <PrefRange
        label="栏宽"
        value={prefs.measure}
        suffix="rem"
        {...IMMERSIVE_LIMITS.measure}
        onChange={(n) => onChange({ measure: n })}
      />

      <label className="mt-1 flex cursor-pointer items-center justify-between gap-2 text-[11px] text-muted-foreground">
        打字机滚动
        <input
          type="checkbox"
          checked={prefs.typewriter}
          onChange={(e) => onChange({ typewriter: e.target.checked })}
          className="size-3.5 accent-[var(--studio-link,#7dd3fc)]"
        />
      </label>
    </div>
  );
}

function PrefRange({
  label,
  value,
  min,
  max,
  step,
  suffix = "",
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (n: number) => void;
}) {
  return (
    <label className="mb-2 flex flex-col gap-1 text-[11px] text-muted-foreground">
      <span className="flex items-center justify-between">
        {label}
        <span className="tabular-nums text-foreground/70">
          {value}
          {suffix}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1 w-full cursor-pointer appearance-none rounded-full bg-foreground/15 accent-[var(--studio-link,#7dd3fc)]"
      />
    </label>
  );
}
