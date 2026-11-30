import type { SceneType } from "./scene-meta";

/**
 * 三套场景主题的多背景图清单。
 *
 * 图片由 D:\知识点图解\背景图 转换而来，统一放在 public/backgrounds/{scene}/ 下，
 * 全部为 WebP。数组顺序即「同一主题内再次选择时」的顺序切换顺序。
 */
export const SCENE_BACKGROUNDS: Record<SceneType, readonly string[]> = {
  rain: [
    "/backgrounds/rain/rain-01.webp",
    "/backgrounds/rain/rain-02.webp",
    "/backgrounds/rain/rain-03.webp",
    "/backgrounds/rain/rain-04.webp",
    "/backgrounds/rain/rain-05.webp",
  ],
  snow: [
    "/backgrounds/snow/snow-01.webp",
    "/backgrounds/snow/snow-02.webp",
    "/backgrounds/snow/snow-03.webp",
    "/backgrounds/snow/snow-04.webp",
  ],
  cloud: [
    "/backgrounds/cloud/cloud-01.webp",
    "/backgrounds/cloud/cloud-02.webp",
    "/backgrounds/cloud/cloud-03.webp",
  ],
};

/** 场景默认（第一张）背景图，用于 SSR 首帧等无法随机的位置 */
export function defaultSceneBackground(scene: SceneType): string {
  return SCENE_BACKGROUNDS[scene][0];
}

/** 随机挑一张该主题的背景图（可选排除当前一张，避免连续两次相同） */
export function pickRandomBackground(scene: SceneType, exclude?: string | null): string {
  const list = SCENE_BACKGROUNDS[scene];
  if (list.length === 1) return list[0];
  const candidates = exclude && list.length > 1 ? list.filter((src) => src !== exclude) : list;
  return candidates[Math.floor(Math.random() * candidates.length)] ?? list[0];
}

/** 同主题内顺序切到下一张（到末尾回到第一张） */
export function nextSceneBackground(scene: SceneType, current: string | null): string {
  const list = SCENE_BACKGROUNDS[scene];
  const index = current ? list.indexOf(current) : -1;
  return list[(index + 1) % list.length] ?? list[0];
}

/** 校验某张图是否属于指定场景（本地存储读回时用） */
export function isSceneBackground(scene: SceneType, src: unknown): src is string {
  return typeof src === "string" && SCENE_BACKGROUNDS[scene].includes(src);
}

/** 随机挑一个场景主题 */
export function pickRandomScene(scenes: readonly SceneType[]): SceneType {
  return scenes[Math.floor(Math.random() * scenes.length)] ?? scenes[0];
}
