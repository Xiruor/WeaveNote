"use client";

import { useScene } from "@/context/scene-context";

/**
 * 全局场景背景。
 *
 * 每个主题下有多张背景图（WebP），由 SceneProvider 在「打开网站」时随机挑一张；
 * 切换场景时用 key 重挂 + 700ms 淡入保留过渡手感
 * （prefers-reduced-motion 下动画会被全局规则压到 0.01ms）。
 */
export function BackgroundVideo() {
  const { scene, background } = useScene();

  return (
    <div
      key={`${scene}:${background}`}
      className="bg-video bg-cover bg-center bg-no-repeat animate-[bg-fade-in_700ms_ease]"
      style={{ backgroundImage: `url('${background}')` }}
      aria-hidden="true"
    />
  );
}
