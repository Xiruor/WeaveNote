"use client";

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  SCENE_COPY,
  DEFAULT_SCENE,
  SCENE_STORAGE_KEY,
  asSceneType,
  getSceneCopy,
  type SceneCopy,
  type SceneType,
} from "@/lib/scene-meta";
import {
  defaultSceneBackground,
  isSceneBackground,
  pickRandomBackground,
  pickRandomScene,
} from "@/lib/scene-backgrounds";

const SCENE_KEYS: readonly SceneType[] = ["rain", "snow", "cloud"];

/** SSR 没有 window：服务端退化为 useEffect，客户端仍是 layout effect（避免首帧闪错背景） */
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

// 把纯数据 / 纯函数 / 类型一起 re-export，让既有客户端文件里
// `import { useSceneCopy, type SceneType, getSceneCopy } from "@/context/scene-context"`
// 的导入路径不用改，保持单点共享。
export type { SceneType, SceneCopy };
export { SCENE_COPY, DEFAULT_SCENE, SCENE_STORAGE_KEY, asSceneType, getSceneCopy };

interface SceneContextValue {
  scene: SceneType;
  setScene: (scene: SceneType) => void;
  /** 切到指定场景并锁定到具体背景图（注册成功等需要确定首屏的场景用） */
  applyScene: (scene: SceneType, background?: string) => void;
  /** 当前场景正在使用的背景图（同主题下有多张，进入网站时随机取一张） */
  background: string;
  /** 当前场景的所有 UI 文案（标题 / slogan / 按钮 / toast 等，直接按语义字段读） */
  copy: SceneCopy;
}

const SceneContext = createContext<SceneContextValue | undefined>(undefined);

const STORAGE_KEY = SCENE_STORAGE_KEY;

/** 把场景同步到 html[data-scene]，让 CSS 变量选择器生效 */
function applySceneToDOM(scene: SceneType) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (root.dataset.scene !== scene) {
    root.dataset.scene = scene;
  }
}

export function SceneProvider({ children }: { children: ReactNode }) {
  const [scene, setSceneState] = useState<SceneType>(DEFAULT_SCENE);
  const [background, setBackground] = useState<string>(() =>
    defaultSceneBackground(DEFAULT_SCENE)
  );

  // 每次打开网站都随机挑一个场景主题 + 该主题下的一张背景图；
  // 客户端导航（App Router）不会重建 Provider，所以同一次停留期间保持不变。
  // 同时把场景写回 localStorage，供登录页等直接读场景的模块保持一致。
  useIsomorphicLayoutEffect(() => {
    const next = pickRandomScene(SCENE_KEYS);
    setSceneState(next);
    setBackground(pickRandomBackground(next));
    applySceneToDOM(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // 隐私模式忽略
    }
  }, []);

  const applyScene = (next: SceneType, background?: string) => {
    setSceneState(next);
    setBackground((current) =>
      background && isSceneBackground(next, background)
        ? background
        : pickRandomBackground(next, current)
    );
    applySceneToDOM(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEY, next);
    }
  };

  const setScene = (next: SceneType) => applyScene(next);

  // 文案绑定：scene 变了 copy 自动切到对应配置
  const copy = useMemo<SceneCopy>(() => SCENE_COPY[scene], [scene]);

  return (
    <SceneContext.Provider value={{ scene, setScene, applyScene, background, copy }}>
      {children}
    </SceneContext.Provider>
  );
}

export function useScene() {
  const ctx = useContext(SceneContext);
  if (!ctx) {
    throw new Error("useScene must be used within a SceneProvider");
  }
  return ctx;
}

/**
 * 直接拿当前场景的文案配置。
 * 用法：
 *   const { roomTitle, roomSlogan } = useSceneCopy();
 *   <h1>{roomTitle}</h1>
 */
export function useSceneCopy(): SceneCopy {
  return useScene().copy;
}
