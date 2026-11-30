"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * 沉浸模式的排版偏好（字体 / 字号 / 行高 / 栏宽 / 打字机滚动）。
 *
 * 只存 localStorage：这是纯个人阅读偏好，不写服务端、不进笔记数据。
 * 首次进入用一套「书卷」默认值，让新用户不用调就有一个舒服的排版。
 */
export interface ImmersivePrefs {
  /** serif = 书卷宋体；sans = 无衬线 */
  font: "serif" | "sans";
  /** 正文字号（px） */
  fontSize: number;
  /** 行高倍数 */
  lineHeight: number;
  /** 正文栏宽（rem） */
  measure: number;
  /** 打字机滚动：光标始终停在视口中部 */
  typewriter: boolean;
}

export const DEFAULT_IMMERSIVE_PREFS: ImmersivePrefs = {
  font: "serif",
  fontSize: 19,
  lineHeight: 2.2,
  measure: 54,
  typewriter: true,
};

// v2：默认字号 18→19px、默认栏宽 42→54rem，升版本让旧偏好自然回落到新默认值
const STORAGE_KEY = "studio-immersive:v2";

export const IMMERSIVE_LIMITS = {
  fontSize: { min: 16, max: 22, step: 1 },
  lineHeight: { min: 1.8, max: 2.4, step: 0.1 },
  // 上限先放到很大，方便试出合适的栏宽后再收紧
  measure: { min: 34, max: 140, step: 2 },
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 存储里的值不可信（用户手改 / 旧版本残留），逐项校验后回落到默认值 */
function sanitize(raw: unknown): ImmersivePrefs {
  const data = (raw ?? {}) as Partial<ImmersivePrefs>;
  const { min: fsMin, max: fsMax } = IMMERSIVE_LIMITS.fontSize;
  const { min: lhMin, max: lhMax } = IMMERSIVE_LIMITS.lineHeight;
  const { min: mMin, max: mMax } = IMMERSIVE_LIMITS.measure;
  return {
    font: data.font === "sans" ? "sans" : "serif",
    fontSize: clamp(Number(data.fontSize) || DEFAULT_IMMERSIVE_PREFS.fontSize, fsMin, fsMax),
    lineHeight: clamp(
      Number(data.lineHeight) || DEFAULT_IMMERSIVE_PREFS.lineHeight,
      lhMin,
      lhMax
    ),
    measure: clamp(Number(data.measure) || DEFAULT_IMMERSIVE_PREFS.measure, mMin, mMax),
    typewriter: data.typewriter !== false,
  };
}

export function useImmersivePrefs() {
  const [prefs, setPrefs] = useState<ImmersivePrefs>(DEFAULT_IMMERSIVE_PREFS);

  // 首帧后再读：服务端渲染没有 localStorage，避免 hydration 不一致
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) setPrefs(sanitize(JSON.parse(raw)));
    } catch {
      // 损坏的 JSON / 隐私模式：静默用默认值
    }
  }, []);

  const update = useCallback((patch: Partial<ImmersivePrefs>) => {
    setPrefs((prev) => {
      const next = sanitize({ ...prev, ...patch });
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // 写不进去不影响本次使用
      }
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    setPrefs(DEFAULT_IMMERSIVE_PREFS);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // 同上
    }
  }, []);

  return { prefs, update, reset };
}
