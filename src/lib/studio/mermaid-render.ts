/**
 * mermaid 的加载、初始化、渲染与结果缓存。
 *
 * 为什么必须缓存：阅读面板是虚拟列表，块滚出视口就卸载、滚回来重新挂载。
 * 没有缓存时每次挂载都要重新 parse（防抖 + 渲染），块高从「代码块高度」
 * 变成「图形高度」，虚拟列表随之重算位置——表现就是上下翻动时页面抖动。
 * 命中缓存后，块挂载的首帧就是最终高度，不再有高度跳变。
 *
 * 同一份源码在不同主题下图色不同，所以缓存按 主题 + 源码哈希 分桶。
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

/** 上一次 initialize 用的主题；mermaid 的配置是全局的，切主题要重新 initialize */
let initializedTheme: MermaidTheme | null = null;

/** mermaid.render 的 id 会落到 DOM 上，必须每次唯一，否则并发渲染会互相覆盖 */
let renderSeq = 0;

/** 从容器往上找第一个不透明背景，用亮度判断深浅（工作台 preset 与站点主题是两套） */
export function surfaceIsDark(start: HTMLElement): boolean {
  let node: HTMLElement | null = start;
  while (node) {
    const match = getComputedStyle(node).backgroundColor.match(
      /rgba?\(([^)]+)\)/
    );
    if (match) {
      const [r, g, b, a = "1"] = match[1].split(",").map((part) => part.trim());
      if (Number(a) > 0.5) {
        return (
          (Number(r) * 299 + Number(g) * 587 + Number(b) * 114) / 1000 < 128
        );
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
  const cached = getCachedDiagram(source, theme);
  if (cached) return cached;

  const mermaid = await loadMermaid();
  if (initializedTheme !== theme) {
    mermaid.initialize({
      startOnLoad: false,
      // strict：标签里的 HTML 一律转义，防止笔记正文里的图注入脚本
      securityLevel: "strict",
      theme,
      // 不追加错误图：解析失败交给调用方回退成代码块
      suppressErrorRendering: true,
      fontFamily,
    });
    initializedTheme = theme;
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
