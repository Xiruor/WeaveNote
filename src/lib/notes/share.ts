import { randomBytes } from "node:crypto";
import type { StudioPreset } from "@/components/studio/use-studio-theme";

// 分享 token：128 位随机数的 base64url（22 字符），不可枚举。
// 校验规则同时用于公开页：非法格式直接 404，不查库。
const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export function generateShareToken(): string {
  return randomBytes(16).toString("base64url");
}

export function isValidShareToken(token: string): boolean {
  return SHARE_TOKEN_PATTERN.test(token);
}

export function sharePath(token: string): string {
  return `/s/${token}`;
}

export type ShareMode = "markdown" | "immersive";

/** 分享排版模式：只接受两个已知值，其余一律按 Markdown 预览排版 */
export function normalizeShareMode(value: unknown): ShareMode {
  return value === "immersive" ? "immersive" : "markdown";
}

// ── 分享主题快照 ────────────────────────────────────────────────────────
//
// 分享时把笔记当前主题存一份快照，公开页按快照渲染。之后笔记再改主题不会
// 影响已分享的页面（不需要同步）。

export interface ShareTheme {
  preset: StudioPreset;
  opacity: number;
  background: string | null;
}

interface SharePresetMeta {
  /** 对应 .studio-theme-{theme} 的变量组 */
  theme: "dark" | "light" | "khaki";
  /** 场景套餐 → 背景图分组；纯色套餐为 null */
  scene: "rain" | "snow" | "cloud" | null;
}

/** 与工作台 PRESET_MAP 保持一致：只在这里维护分享页需要的两个维度 */
const SHARE_PRESET_META: Record<StudioPreset, SharePresetMeta> = {
  "dark-rain": { theme: "dark", scene: "rain" },
  "light-snow": { theme: "dark", scene: "snow" },
  "khaki-cloud": { theme: "dark", scene: "cloud" },
  "dark-pure": { theme: "dark", scene: null },
  "light-pure": { theme: "light", scene: null },
  "khaki-pure": { theme: "khaki", scene: null },
  "matcha-pure": { theme: "light", scene: null },
};

/** 老分享没有主题快照时沿用原来的暗色工作台外观 */
export const DEFAULT_SHARE_THEME: ShareTheme = {
  preset: "dark-pure",
  opacity: 30,
  background: null,
};

export function isSharePreset(value: unknown): value is StudioPreset {
  return typeof value === "string" && value in SHARE_PRESET_META;
}

export function sharePresetMeta(preset: StudioPreset): SharePresetMeta {
  return SHARE_PRESET_META[preset];
}

/** 背景图只接受 /backgrounds/{scene}/xxx.webp 这类本站资源，避免把任意 URL 写进公开页样式 */
const SHARE_BACKGROUND_PATTERN = /^\/backgrounds\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)?$/;

/** 存储 / 请求里的主题都不可信：逐项校验，非法返回 null */
export function normalizeShareTheme(value: unknown): ShareTheme | null {
  if (!value || typeof value !== "object") return null;
  const obj = value as Record<string, unknown>;
  if (!isSharePreset(obj.preset)) return null;
  const opacity =
    typeof obj.opacity === "number" && Number.isFinite(obj.opacity)
      ? Math.min(100, Math.max(0, Math.round(obj.opacity)))
      : 30;
  const background =
    typeof obj.background === "string" && SHARE_BACKGROUND_PATTERN.test(obj.background)
      ? obj.background
      : null;
  return { preset: obj.preset, opacity, background };
}

/** 数据库里存的是 JSON 字符串；解析失败按没有快照处理 */
export function parseStoredShareTheme(raw: string | null | undefined): ShareTheme | null {
  if (!raw) return null;
  try {
    return normalizeShareTheme(JSON.parse(raw));
  } catch {
    return null;
  }
}
