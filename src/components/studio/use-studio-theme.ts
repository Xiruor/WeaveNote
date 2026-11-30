"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { bumpMermaidCacheVersion } from "@/lib/studio/mermaid-render";
import type { SceneType } from "@/lib/scene-meta";
import {
  defaultSceneBackground,
  isSceneBackground,
  nextSceneBackground,
  pickRandomBackground,
} from "@/lib/scene-backgrounds";
import {
  writeStudioNoteTheme,
  writeStudioPrefsCookie,
  type StudioThemeValue,
} from "@/lib/studio/prefs-cookie";

/**
 * SSR 期间没有 window，useLayoutEffect 会告警且不执行；服务端退化成 useEffect。
 * 客户端仍是 layout effect —— 这是「读 localStorage 又不闪屏」的关键。
 */
const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * 允许 CSS 自定义属性（--x）的 style 对象。
 * React 的 CSSProperties 没有索引签名，直接写 `--foo` 会被判为多余属性，
 * 此前靠每处 `as any` 绕过。这里把自定义属性补进类型，去掉那些 any。
 */
export type CSSVarStyle = CSSProperties & Record<`--${string}`, string | number>;

/* ────────────────────────────────────────────────────────────
   7 预设套餐：每个套餐绑定 主题色 + 背景，不可单独拆分
   ──────────────────────────────────────────────────────────── */

export type StudioPreset =
  | "dark-rain" // 雨林：dark + rain 视频
  | "light-snow" // 雪日：light + snow 图
  | "khaki-cloud" // 暖云：黑底白字 + cloud 图
  | "dark-pure" // 暗色：dark 无背景
  | "light-pure" // 亮色：light 无背景
  | "khaki-pure" // 卡其：khaki 无背景
  | "matcha-pure"; // 抹茶：light 淡白绿 无背景

/** 内部主题色（映射到 CSS .studio-theme-{dark|light|khaki}） */
export type StudioTheme = "dark" | "light" | "khaki";

/** 背景类型 */
export type StudioBgType = "image" | "video" | "none";

interface PresetConfig {
  theme: StudioTheme;
  bgType: StudioBgType;
  label: string;
  /** 是否带背景图/视频 */
  hasBg: boolean;
}

const PRESET_MAP: Record<StudioPreset, PresetConfig> = {
  "dark-rain": { theme: "dark", bgType: "image", label: "雨林", hasBg: true },
  "light-snow": { theme: "dark", bgType: "image", label: "雪日", hasBg: true },
  "khaki-cloud": { theme: "dark", bgType: "image", label: "暖云", hasBg: true }, // 黑底白字
  "dark-pure": { theme: "dark", bgType: "none", label: "暗色", hasBg: false },
  "light-pure": { theme: "light", bgType: "none", label: "亮色", hasBg: false },
  "khaki-pure": { theme: "khaki", bgType: "none", label: "卡其", hasBg: false },
  "matcha-pure": { theme: "light", bgType: "none", label: "抹茶", hasBg: false },
};

/** 场景套餐 → 所属主题（同一主题下有多张背景图，切换时随机 / 顺序取用） */
const PRESET_SCENE: Partial<Record<StudioPreset, SceneType>> = {
  "dark-rain": "rain",
  "light-snow": "snow",
  "khaki-cloud": "cloud",
};

/** 透明度固定的套餐（不支持调整） */
const FIXED_OPACITY_PRESETS: Partial<Record<StudioPreset, number>> = {
  "light-snow": 50,
  "dark-rain": 90,
};

/** 透明度范围限制的套餐（支持调整但限定范围 + 自定义标签） */
const OPACITY_RANGE_PRESETS: Partial<
  Record<StudioPreset, { min: number; max: number; default: number; label: string }>
> = {
  "khaki-cloud": { min: 50, max: 90, default: 70, label: "氛围" },
};

export function getPresetConfig(preset: StudioPreset): PresetConfig {
  return PRESET_MAP[preset];
}

const STORAGE_KEY = "studio-theme:v3";
/** 单篇笔记的主题记忆：每篇笔记独立记住自己上次选的主题 */
const NOTE_STORAGE_PREFIX = "studio-theme:note:v1:";
const GLOBAL_SCENE_KEY = "summer-checkin-scene";
const VALID_PRESETS = Object.keys(PRESET_MAP) as StudioPreset[];

function noteStorageKey(scopeKey?: string): string | null {
  return scopeKey ? `${NOTE_STORAGE_PREFIX}${scopeKey}` : null;
}

interface Persisted {
  preset: StudioPreset;
  opacity: number; // 0-100
  /** 当前主题正在使用的背景图（场景套餐用；纯色套餐保留但不生效） */
  background: string | null;
}

/** SSR 首帧必须与客户端一致：用确定性的默认图，随机取图放在挂载后的 layout effect */
const DEFAULT: Persisted = {
  preset: "dark-rain",
  opacity: 30,
  background: defaultSceneBackground("rain"),
};

/** 全局 Scene → Studio Preset 映射（首次进 Studio 时，跟随全局场景走） */
const SCENE_TO_PRESET: Record<string, StudioPreset> = {
  rain: "dark-rain",
  snow: "light-snow",
  cloud: "khaki-cloud",
};

/** 每个场景 preset 的默认透明度（和现有 fixed/range 默认保持一致） */
const SCENE_DEFAULT_OPACITY: Record<StudioPreset, number> = {
  "dark-rain": 90, // FIXED_OPACITY_PRESETS 里的固定值
  "light-snow": 50, // FIXED_OPACITY_PRESETS 里的固定值
  "khaki-cloud": 70, // OPACITY_RANGE_PRESETS 里的 default
  "dark-pure": 30,
  "light-pure": 30,
  "khaki-pure": 30,
  "matcha-pure": 30,
};

/** 取某个套餐应使用的背景图：优先沿用存储值（仍属于该主题才有效），否则随机一张 */
function resolveBackground(preset: StudioPreset, stored: unknown): string | null {
  const scene = PRESET_SCENE[preset];
  if (!scene) return null;
  return isSceneBackground(scene, stored) ? stored : pickRandomBackground(scene);
}

/**
 * 首帧（SSR + hydration）专用：同样的输入必须得到同样的结果。
 * 这里不能随机取图，否则服务端和客户端各自随机一张，hydration 内容和背景都会对不上。
 */
function deterministicBackground(preset: StudioPreset, stored: string | null): string | null {
  const scene = PRESET_SCENE[preset];
  if (!scene) return null;
  return isSceneBackground(scene, stored) ? stored : defaultSceneBackground(scene);
}

function parsePersisted(raw: string | null): Persisted {
  if (!raw) return DEFAULT;
  try {
    const obj = JSON.parse(raw) as Partial<Persisted>;
    const preset = VALID_PRESETS.includes(obj.preset as StudioPreset)
      ? (obj.preset as StudioPreset)
      : DEFAULT.preset;
    return {
      preset,
      opacity:
        typeof obj.opacity === "number"
          ? Math.min(100, Math.max(0, Math.round(obj.opacity)))
          : DEFAULT.opacity,
      background: resolveBackground(preset, obj.background),
    };
  } catch {
    return DEFAULT;
  }
}

/**
 * 读取本地存储的主题偏好。
 *
 * **只能在挂载之后调用**（由 useStudioTheme 里的 layout effect 调），
 * 不能在 useState 初始化器里调——那会让客户端首帧与服务端不一致，触发 hydration 失败。
 * SSR / 非浏览器环境返回 DEFAULT。
 *
 * 规则：
 *  1. 已有本篇笔记的主题记录 → 直接沿用（每篇笔记独立记忆上次选的主题）
 *  2. 没有 → 用全局最近一次选择的主题（studio-theme:v3 / 旧 v2）
 *  3. 再没有 → 跟随全局 scene 选对应 preset：rain→dark-rain / snow→light-snow / cloud→khaki-cloud
 *  4. 背景图在记录有效时沿用；首次 / 不属于该主题时随机取一张
 */
function readInitialPersisted(scopeKey?: string): Persisted {
  if (typeof window === "undefined") return DEFAULT;
  try {
    const scopedKey = noteStorageKey(scopeKey);
    const studioRaw =
      (scopedKey ? window.localStorage.getItem(scopedKey) : null) ??
      window.localStorage.getItem(STORAGE_KEY) ??
      // 兼容旧版（v2 只有 preset + opacity）：首次升级不丢用户上次选的主题
      window.localStorage.getItem("studio-theme:v2");
    if (studioRaw) return parsePersisted(studioRaw);

    // Studio 主题从未存过 → 看全局场景选择
    const scene = window.localStorage.getItem(GLOBAL_SCENE_KEY);
    const presetFromScene = scene ? SCENE_TO_PRESET[scene] : undefined;
    if (presetFromScene) {
      return {
        preset: presetFromScene,
        opacity: SCENE_DEFAULT_OPACITY[presetFromScene] ?? DEFAULT.opacity,
        background: resolveBackground(presetFromScene, null),
      };
    }
    return {
      ...DEFAULT,
      background: resolveBackground(DEFAULT.preset, null),
    };
  } catch {
    return DEFAULT;
  }
}

/** 这篇笔记在 localStorage 里是否已经有主题记录（有则以本地为准，cookie 只是镜像） */
function hasStoredNoteTheme(scopeKey: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Boolean(window.localStorage.getItem(noteStorageKey(scopeKey) ?? ""));
  } catch {
    return false;
  }
}

/** 老用户只写过 localStorage：把全局偏好镜像进 cookie，别的笔记下次也能首帧直出 */
function mirrorGlobalPrefsToCookie(): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = parsePersisted(raw);
    writeStudioPrefsCookie({
      global: {
        preset: parsed.preset,
        opacity: FIXED_OPACITY_PRESETS[parsed.preset] ?? parsed.opacity,
        background: parsed.background,
      },
    });
  } catch {
    /* 隐私模式 ignore */
  }
}

/** 固定透明度 / 区间限制套餐 → 把存下来的透明度规整到合法值 */
function normalizeOpacity(preset: StudioPreset, opacity: number): number {
  const fixed = FIXED_OPACITY_PRESETS[preset];
  if (fixed !== undefined) return fixed;
  const range = OPACITY_RANGE_PRESETS[preset];
  if (range && (opacity < range.min || opacity > range.max)) return range.default;
  return opacity;
}

export function useStudioTheme(
  scopeKey?: string,
  /**
   * 服务端从 cookie 解析出的上次主题。
   *
   * 有值时首帧（SSR + hydration）就直接是上次的样子，不会再「先雨林、再变回上次」。
   * 服务端与客户端拿到的是同一个 prop，两边渲染结果一致，不会 hydration 失败。
   * 没有时（首次访问 / 没写过 cookie）退回 DEFAULT，再在 layout effect 里读本地存储。
   */
  initialTheme?: StudioThemeValue
): {
  preset: StudioPreset;
  setPreset: (p: StudioPreset) => void;
  theme: StudioTheme;
  opacity: number;
  setOpacity: (n: number) => void;
  rootStyle: CSSProperties;
  bgType: StudioBgType;
  bgSrc: string | null;
  hasBg: boolean;
  canAdjustOpacity: boolean;
  opacityMin: number;
  opacityMax: number;
  opacityLabel: string;
} {
  /**
   * 首帧**不能**在初始化器里读 localStorage：
   * 服务端读不到，只能渲染 DEFAULT；客户端首帧若直接读，两边渲染出的 preset 不同
   * （服务端「雨林」/ 客户端「暖云」），React 判定 hydration 失败并重建子树，
   * 用户看到的还是一闪。
   *
   * 所以走两条路：
   *  1. 服务端已从 cookie 拿到上次主题 → initialTheme 有值，SSR 首帧就是最终样子；
   *  2. 没有 cookie（首次访问）→ 退回 DEFAULT，挂载后在 layout effect 里读本地存储，
   *     layout effect 在绘制前执行，中间态不会被画出来。
   */
  const [persisted, setPersisted] = useState<Persisted>(() =>
    initialTheme
      ? {
          preset: initialTheme.preset,
          opacity: normalizeOpacity(initialTheme.preset, initialTheme.opacity),
          background: deterministicBackground(initialTheme.preset, initialTheme.background),
        }
      : DEFAULT
  );
  const { preset, opacity, background } = persisted;
  /** 已经完成初始化的 scope：StrictMode 会重放 effect，避免二次读取 + 二次随机 */
  const hydratedScopeRef = useRef<string | undefined | null>(null);

  /** 把主题写进本地：全局是「最近一次选择」，笔记维度是「这篇笔记自己的主题」 */
  const persistTheme = useMemo(
    () => (next: Persisted, writeGlobal: boolean) => {
      const value: StudioThemeValue = {
        preset: next.preset,
        opacity: FIXED_OPACITY_PRESETS[next.preset] ?? next.opacity,
        background: next.background,
      };
      try {
        const payload = JSON.stringify(value);
        if (writeGlobal) localStorage.setItem(STORAGE_KEY, payload);
        const scopedKey = noteStorageKey(scopeKey);
        if (scopedKey) localStorage.setItem(scopedKey, payload);
      } catch {
        /* 隐私模式 ignore */
      }
      // 同一份偏好镜像到 cookie：服务端下次就能直接渲染成上次的样子
      if (scopeKey) writeStudioNoteTheme(scopeKey, value);
      if (writeGlobal) writeStudioPrefsCookie({ global: value });
    },
    [scopeKey]
  );

  useIsomorphicLayoutEffect(() => {
    // StrictMode 下 effect 会执行两遍：第二遍若重读刚被写入的默认值会把主题冲掉
    if (hydratedScopeRef.current === scopeKey) return;
    hydratedScopeRef.current = scopeKey;

    // 这篇笔记本地没有记录、但 cookie 有（清过 localStorage / 换设备等）→ 沿用 cookie 里的，
    // 否则会把刚由服务端渲染好的主题又冲回默认值。
    const initial =
      initialTheme && (!scopeKey || !hasStoredNoteTheme(scopeKey))
        ? {
            preset: initialTheme.preset,
            opacity: initialTheme.opacity,
            background: deterministicBackground(initialTheme.preset, initialTheme.background),
          }
        : readInitialPersisted(scopeKey);
    const next: Persisted = {
      preset: initial.preset,
      opacity: normalizeOpacity(initial.preset, initial.opacity),
      background: initial.background,
    };
    setPersisted((prev) =>
      prev.preset === next.preset &&
      prev.opacity === next.opacity &&
      prev.background === next.background
        ? prev
        : next
    );
    // 把这篇笔记当前的主题固化下来（只写笔记维度，不动全局「最近主题」）
    persistTheme(next, false);
    mirrorGlobalPrefsToCookie();
  }, [scopeKey, persistTheme, initialTheme]);

  const config = useMemo(() => PRESET_MAP[preset], [preset]);
  const theme = config.theme;
  const bgType = config.bgType;
  const bgSrc = bgType === "image" ? background : null;
  const hasBg = config.hasBg;

  const fixedOpacity = FIXED_OPACITY_PRESETS[preset];
  const rangeConfig = OPACITY_RANGE_PRESETS[preset];
  const canAdjustOpacity = !fixedOpacity;
  const opacityMin = rangeConfig?.min ?? 0;
  const opacityMax = rangeConfig?.max ?? 100;
  const opacityLabel = rangeConfig?.label ?? "透明度";

  /**
   * 透明度语义：
   * opacity(%) = 面板透出背景的比例：100% = 面板全透明，0% = 面板纯底色
   * panel-surface alpha = 1 - opacity/100
   * header alpha = 1 - max(0, (opacity - 15)) / 100  （顶栏多 15% 保护）
   *
   * 纯色套餐（无背景）：面板与顶栏完全不透明，忽略 opacity
   * 固定透明度套餐：使用固定值，不允许调整
   */
  const rootStyle: CSSVarStyle = useMemo(() => {
    const effectiveOpacity = fixedOpacity ?? opacity;
    const alpha = hasBg ? 1 - effectiveOpacity / 100 : 1;
    const headerAlpha = hasBg ? 1 - Math.max(0, effectiveOpacity - 15) / 100 : 1;
    return {
      "--studio-theme": theme,
      ...(bgType === "image" && bgSrc ? { "--studio-bg-url": `url(${bgSrc})` } : {}),
      "--studio-opacity-raw": `${effectiveOpacity}`,
      "--studio-surface-alpha": `${alpha}`,
      "--studio-header-alpha": `${headerAlpha}`,
    };
  }, [theme, bgType, bgSrc, opacity, hasBg, fixedOpacity]);

  function setPreset(p: StudioPreset) {
    const prev = persisted;
    const fixed = FIXED_OPACITY_PRESETS[p];
    const range = OPACITY_RANGE_PRESETS[p];
    const opacityNext =
      fixed !== undefined
        ? fixed
        : range && (prev.opacity < range.min || prev.opacity > range.max)
          ? range.default
          : prev.opacity;

    // 场景套餐：切到别的主题时随机一张；再次选择当前主题则顺序切到下一张
    const scene = PRESET_SCENE[p];
    let background = prev.background;
    if (scene) {
      background =
        p === prev.preset
          ? nextSceneBackground(scene, prev.background)
          : pickRandomBackground(scene);
    }
    const next: Persisted = { preset: p, opacity: opacityNext, background };
    setPersisted(next);
    // 用户主动选择：写全局「最近主题」+ 本篇笔记主题
    persistTheme(next, true);
    // 切 preset 时强制让 mermaid 下次重渲染（preset 变了 = 画布颜色变了，
    // themeVariables 的 background / 主色是硬编码的稳定值，所以其实不变——
    // 但如果以后要把 themeVariables 跟着 preset 走，这行就得保留）
    bumpMermaidCacheVersion();
  }
  function setOpacity(n: number) {
    if (fixedOpacity !== undefined) return; // 固定透明度套餐不允许调整
    const min = rangeConfig?.min ?? 0;
    const max = rangeConfig?.max ?? 100;
    const clamped = Math.min(max, Math.max(min, Math.round(n)));
    if (clamped === persisted.opacity) return;
    const next: Persisted = { ...persisted, opacity: clamped };
    setPersisted(next);
    persistTheme(next, true);
  }

  return {
    preset,
    setPreset,
    theme,
    opacity,
    setOpacity,
    rootStyle,
    bgType,
    bgSrc,
    hasBg,
    canAdjustOpacity,
    opacityMin,
    opacityMax,
    opacityLabel,
  };
}
