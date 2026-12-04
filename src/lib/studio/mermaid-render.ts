/**
 * mermaid 的加载、初始化、渲染与结果缓存。
 *
 * 为什么必须缓存：阅读面板是虚拟列表，块滚出视口就卸载、滚回来重新挂载。
 * 没有缓存时每次挂载都要重新 parse（防抖 + 渲染），块高从「代码块高度」
 * 变成「图形高度」，虚拟列表随之重算位置——表现就是上下翻动时页面抖动。
 * 命中缓存后，块挂载的首帧就是最终高度，不再有高度跳变。
 *
 * 同一份源码在不同主题下图色不同，所以缓存按 主题 + 源码哈希 分桶。
 * themeVariables 改了配色后清一次缓存（切换预设时 bumpThemeVariablesVersion）
 * 让下图自动重渲染。
 */

export type MermaidTheme = "dark" | "default";

/** 缓存条数上限；超出按插入顺序淘汰最早的 */
const CACHE_LIMIT = 80;

/** key = `${theme}:${hash(source)}`，svg 是 mermaid.render 的完整输出 */
const svgCache = new Map<string, string>();

function hashSource(source: string): number {
  let hash = 5381;
  for (let i = 0; i < source.length; i += 1) {
    hash = ((hash << 5) + hash + source.charCodeAt(i)) | 0;
  }
  return hash;
}

function cacheKey(source: string, theme: MermaidTheme) {
  return `${theme}:${hashSource(source)}`;
}

export function getCachedDiagram(
  source: string,
  theme: MermaidTheme
): string | null {
  return svgCache.get(cacheKey(source, theme)) ?? null;
}

/** 主题未知时也先取一份：让块首帧就有最终高度，配色稍后由 layout effect 校正 */
export function getAnyCachedDiagram(source: string): string | null {
  return (
    getCachedDiagram(source, "dark") ?? getCachedDiagram(source, "default")
  );
}

function setCachedDiagram(source: string, theme: MermaidTheme, svg: string) {
  if (svgCache.size >= CACHE_LIMIT) {
    const oldest = svgCache.keys().next().value;
    if (oldest) svgCache.delete(oldest);
  }
  svgCache.set(cacheKey(source, theme), svg);
}

/**
 * 强制清缓存：mermaid themeVariables 配色更新后（调 bumpMermaidCacheVersion）
 * 下一次 renderDiagram 之前自动调用一次，避免老配色的 SVG 还在。
 */
export function clearDiagramCache(): void {
  svgCache.clear();
}

type MermaidModule = typeof import("mermaid").default;

/** mermaid 全局只加载一次；失败时清空，下次还能重试 */
let mermaidLoader: Promise<MermaidModule> | null = null;
function loadMermaid(): Promise<MermaidModule> {
  if (!mermaidLoader) {
    mermaidLoader = import("mermaid")
      .then((mod) => mod.default)
      .catch((error: unknown) => {
        mermaidLoader = null;
        throw error;
      });
  }
  return mermaidLoader;
}

// ── themeVariables ──────────────────────────────────────────────────────
//
// mermaid 内置主题（dark: 深紫底 #0d1117，default: 米白底 #fafafa）和我们外层
// 画布底色不完全一致。纯色预设还能容忍，但带背景图的场景预设里，SVG 底色和
// 背景图融在一起，节点边界消失、文字看不清。这里强制覆盖成稳定的黑 / 白，
// 让 SVG 输出里自带一层独立的底色，和外层画布解耦。

const THEME_VARIABLES_DARK = {
  background: "#0c0c0c",
  primaryColor: "#1c1c1c",
  primaryTextColor: "#e8e8e8",
  primaryBorderColor: "#2a2a2a",
  lineColor: "#555555",
  secondaryColor: "#181818",
  tertiaryColor: "#222222",
  textColor: "#e8e8e8",
  mainBkg: "#1c1c1c",
  nodeBorder: "#2a2a2a",
  clusterBkg: "#141414",
  clusterBorder: "#333333",
  titleColor: "#ffffff",
  edgeLabelBackground: "#0c0c0c",
};

const THEME_VARIABLES_DEFAULT = {
  background: "#ffffff",
};

function themeVariablesFor(theme: MermaidTheme): Record<string, string> {
  return theme === "dark" ? THEME_VARIABLES_DARK : THEME_VARIABLES_DEFAULT;
}

/**
 * 当前 themeVariables 版本号。切预设时 bumpMermaidCacheVersion() 调用后，
 * renderDiagram 里发现版本号变了就清缓存 + 重新 initialize。
 *
 * 之所以不直接在切预设时就清，是因为切换是在编辑器组件里触发的，那时还没
 * 加载 mermaid，清了也白清——等到下一次 renderDiagram 被调用时再做才有效。
 */
let cacheVersion = 0;
let lastAppliedCacheVersion = -1;

/** 切主题后调一次，让下图在下一次 renderDiagram 时自动重渲染 */
export function bumpMermaidCacheVersion(): void {
  cacheVersion += 1;
}

// ── 渲染 ────────────────────────────────────────────────────────────────

/** 上一次 initialize 用的主题 + themeVariables 快照；变了就重 initialize */
let initializedTheme: MermaidTheme | null = null;
let initializedVarsSnap = "";

/** mermaid.render 的 id 会落到 DOM 上，必须每次唯一，否则并发渲染会互相覆盖 */
let renderSeq = 0;

/**
 * 解析 #rgb / #rrggbb / rgb() / rgba() 的亮度（0–255）；解析不了返回 null。
 * 只看 RGB，忽略 alpha——这里判断的是「色板深浅」，不是叠加后的实际颜色。
 */
function luminanceOf(color: string): number | null {
  const value = color.trim();
  if (!value) return null;

  let r: number;
  let g: number;
  let b: number;
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const digits =
      hex[1].length === 3
        ? hex[1]
            .split("")
            .map((char) => char + char)
            .join("")
        : hex[1];
    r = parseInt(digits.slice(0, 2), 16);
    g = parseInt(digits.slice(2, 4), 16);
    b = parseInt(digits.slice(4, 6), 16);
  } else {
    const rgb = value.match(/rgba?\(([^)]+)\)/);
    if (!rgb) return null;
    const [rr, gg, bb] = rgb[1].split(",").map((part) => Number(part.trim()));
    if ([rr, gg, bb].some((part) => Number.isNaN(part))) return null;
    r = rr;
    g = gg;
    b = bb;
  }

  return (r * 299 + g * 587 + b * 114) / 1000;
}

/** 从容器往上找第一个不透明背景，用亮度判断深浅（工作台 preset 与站点主题是两套） */
export function surfaceIsDark(start: HTMLElement): boolean {
  // 优先读工作台色板：场景预设是「照片 + 半透明遮罩」，祖先链上没有任何不透明
  // 背景色，采样 backgroundColor 会一路穿到 body，按站点主题误判成浅色——
  // 结果深色画布上渲染出浅色节点，文字又继承工作台的浅色，浅底浅字看不清。
  const vars = getComputedStyle(start);
  const palette = luminanceOf(vars.getPropertyValue("--studio-base"));
  if (palette !== null) return palette < 128;

  let node: HTMLElement | null = start;
  while (node) {
    const color = getComputedStyle(node).backgroundColor;
    const match = color.match(/rgba?\(([^)]+)\)/);
    if (match) {
      const [, , , alpha = "1"] = match[1].split(",").map((part) => part.trim());
      if (Number(alpha) > 0.5) {
        const lum = luminanceOf(color);
        if (lum !== null) return lum < 128;
      }
    }
    node = node.parentElement;
  }
  return document.documentElement.classList.contains("dark");
}

/** 渲染一张图；命中缓存直接返回，失败抛出（调用方决定回退策略） */
export async function renderDiagram(
  source: string,
  theme: MermaidTheme,
  fontFamily?: string
): Promise<string> {
  // themeVariables 版本变了：清缓存 + 强制重 initialize
  if (lastAppliedCacheVersion !== cacheVersion) {
    svgCache.clear();
    initializedTheme = null;
    initializedVarsSnap = "";
    lastAppliedCacheVersion = cacheVersion;
  }

  const cached = getCachedDiagram(source, theme);
  if (cached) return cached;

  const mermaid = await loadMermaid();
  const vars = themeVariablesFor(theme);
  const varsSnap = JSON.stringify(vars);
  if (initializedTheme !== theme || initializedVarsSnap !== varsSnap) {
    mermaid.initialize({
      startOnLoad: false,
      // strict：标签里的 HTML 一律转义，防止笔记正文里的图注入脚本
      securityLevel: "strict",
      theme,
      themeVariables: vars,
      // 不追加错误图：解析失败交给调用方回退成代码块
      suppressErrorRendering: true,
      fontFamily,
    });
    initializedTheme = theme;
    initializedVarsSnap = varsSnap;
  }

  renderSeq += 1;
  const { svg } = await mermaid.render(`mermaid-${renderSeq}`, source);
  setCachedDiagram(source, theme, svg);
  return svg;
}

/** 新一批预渲染任务会把旧任务顶掉，避免打字时堆积 */
let preloadGeneration = 0;

/**
 * 预渲染整篇笔记里的图。
 *
 * 虚拟列表不会提前挂载未进入视口的块，等块挂载再解析就晚了——块高会在滚动
 * 中途变化。打开笔记、内容静止后先把图渲染进缓存，滚到哪里都是首帧定高。
 * 语法错误的图直接跳过，由块自己回退成代码块。
 */
export async function preloadDiagrams(
  sources: string[],
  theme: MermaidTheme,
  fontFamily?: string
): Promise<void> {
  preloadGeneration += 1;
  const generation = preloadGeneration;

  for (const source of sources) {
    if (generation !== preloadGeneration) return;
    if (getCachedDiagram(source, theme)) continue;
    try {
      await renderDiagram(source, theme, fontFamily);
    } catch {
      // 单张图失败不影响其余图
    }
  }
}
