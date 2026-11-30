/**
 * 文档工作台的偏好 cookie。
 *
 * localStorage 在服务端读不到，SSR 只能先渲染默认主题（雨林），等 hydration
 * 后再被本地偏好纠正——用户看到的就是「进笔记页顶栏先是雨林配色，然后才
 * 变成上次选的主题（专注模式下则是先出现再收起）」。
 *
 * 把同一份偏好镜像到 cookie（服务端可读）后，笔记页就能在 SSR 阶段直接渲染
 * 成上次的样子，首帧即最终态，不再有这段中间过程。
 *
 * 这里只放纯函数（解析 / 序列化 / 浏览器读写），不依赖 next/headers，
 * 服务端页面与客户端组件都能引用。
 */

import type { StudioPreset } from "@/components/studio/use-studio-theme";

export const STUDIO_PREFS_COOKIE = "studio-prefs";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
/** 只记住最近打开的若干篇笔记，避免 cookie 无限增长 */
const MAX_NOTES = 12;

const VALID_PRESETS: readonly string[] = [
  "dark-rain",
  "light-snow",
  "khaki-cloud",
  "dark-pure",
  "light-pure",
  "khaki-pure",
  "matcha-pure",
];

export type StudioWritingMode = "markdown" | "immersive";

export interface StudioThemeValue {
  preset: StudioPreset;
  opacity: number;
  background: string | null;
}

export interface StudioPrefsCookie {
  /** 各篇笔记上次使用的主题（插入顺序 = 最近使用顺序） */
  notes?: Record<string, StudioThemeValue>;
  /** 最近一次选择的主题（新笔记 / 没有笔记记录时沿用） */
  global?: StudioThemeValue;
  /** 专注模式 */
  focus?: boolean;
  /** 写作模式 */
  writing?: StudioWritingMode;
}

function parseTheme(value: unknown): StudioThemeValue | undefined {
  if (!value || typeof value !== "object") return undefined;
  const obj = value as Record<string, unknown>;
  if (typeof obj.preset !== "string" || !VALID_PRESETS.includes(obj.preset)) return undefined;
  const opacity =
    typeof obj.opacity === "number" && Number.isFinite(obj.opacity)
      ? Math.min(100, Math.max(0, Math.round(obj.opacity)))
      : 30;
  const background =
    typeof obj.background === "string" && obj.background.startsWith("/backgrounds/")
      ? obj.background
      : null;
  return { preset: obj.preset as StudioPreset, opacity, background };
}

/** cookie 里的值不可信：逐项校验，坏的字段直接丢弃 */
export function parseStudioPrefsCookie(raw: string | null | undefined): StudioPrefsCookie {
  if (!raw) return {};
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const next: StudioPrefsCookie = {};
    if (obj.notes && typeof obj.notes === "object") {
      const notes: Record<string, StudioThemeValue> = {};
      for (const [id, value] of Object.entries(obj.notes as Record<string, unknown>)) {
        if (!id) continue;
        const theme = parseTheme(value);
        if (theme) notes[id] = theme;
      }
      if (Object.keys(notes).length > 0) next.notes = notes;
    }
    const global = parseTheme(obj.global);
    if (global) next.global = global;
    if (typeof obj.focus === "boolean") next.focus = obj.focus;
    if (obj.writing === "markdown" || obj.writing === "immersive") next.writing = obj.writing;
    return next;
  } catch {
    return {};
  }
}

/** 服务端用：当前笔记应使用的主题（笔记维度优先，其次全局最近主题） */
export function resolveStudioTheme(
  prefs: StudioPrefsCookie,
  noteId: string
): StudioThemeValue | undefined {
  return prefs.notes?.[noteId] ?? prefs.global;
}

export function readStudioPrefsCookie(): StudioPrefsCookie {
  if (typeof document === "undefined") return {};
  const prefix = `${STUDIO_PREFS_COOKIE}=`;
  for (const item of document.cookie.split("; ")) {
    if (item.startsWith(prefix)) {
      return parseStudioPrefsCookie(decodeURIComponent(item.slice(prefix.length)));
    }
  }
  return {};
}

/** 增量更新：没传的字段保持原值（主题、专注模式、写作模式各写各的） */
export function writeStudioPrefsCookie(patch: Partial<StudioPrefsCookie>): void {
  if (typeof document === "undefined") return;
  try {
    const next = { ...readStudioPrefsCookie(), ...patch };
    document.cookie = `${STUDIO_PREFS_COOKIE}=${encodeURIComponent(
      JSON.stringify(next)
    )}; path=/; max-age=${MAX_AGE_SECONDS}; samesite=lax`;
  } catch {
    // 隐私模式等场景忽略
  }
}

/** 记下某篇笔记的主题（最近使用的最多保留 MAX_NOTES 篇） */
export function writeStudioNoteTheme(noteId: string, theme: StudioThemeValue): void {
  if (typeof document === "undefined") return;
  const notes: Record<string, StudioThemeValue> = { ...(readStudioPrefsCookie().notes ?? {}) };
  // 重新插入到末尾，让「最近使用」的顺序正确
  delete notes[noteId];
  notes[noteId] = theme;
  const ids = Object.keys(notes);
  for (const id of ids.slice(0, Math.max(0, ids.length - MAX_NOTES))) {
    delete notes[id];
  }
  writeStudioPrefsCookie({ notes });
}
