"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { MarkdownRenderer } from "@/components/ai/markdown-renderer";
import { FocusOutline } from "@/components/studio/focus-outline";
import { extractHeadings, type HeadingInfo } from "@/lib/studio/outline";

interface SharedNoteReaderProps {
  content: string;
  /** 写作模式：沉浸式窄栏排版；否则 Markdown 阅读面板排版（固定暗色） */
  immersive: boolean;
  /** 写作模式使用的场景配色变量；Markdown 模式固定用工作室暗色主题 */
  style: CSSProperties;
}

const HEADING_SELECTOR = "h1,h2,h3,h4,h5,h6";

// 只读分享页正文：复用 Markdown 专注模式的细刻度目录。
// 目录条吸在视口左侧，悬停展开；正文标题在 DOM 中的顺序与 extractHeadings
// 一致，所以第 n 个标题就是目录第 n 项，不需要给标题补 id。
export function SharedNoteReader({
  content,
  immersive,
  style,
}: SharedNoteReaderProps) {
  const bodyRef = useRef<HTMLElement | null>(null);
  const headings = useMemo(() => extractHeadings(content), [content]);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  // 滚动高亮：取最后一个已滚过视口顶部（留出粘性页头高度）的标题
  useEffect(() => {
    const root = bodyRef.current;
    if (!root || headings.length === 0) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const elements = root.querySelectorAll<HTMLElement>(HEADING_SELECTOR);
      let next: number | null = elements.length > 0 ? 0 : null;
      elements.forEach((element, index) => {
        if (element.getBoundingClientRect().top <= 120) next = index;
      });
      setActiveIndex(next);
    };
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [headings]);

  const navigate = useCallback(
    (heading: HeadingInfo) => {
      const root = bodyRef.current;
      if (!root) return;
      const index = headings.indexOf(heading);
      const element = root.querySelectorAll<HTMLElement>(HEADING_SELECTOR)[index];
      element?.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    [headings]
  );

  return (
    <div className="relative">
      {headings.length > 0 && (
        <FocusOutline
          headings={headings}
          activeIndex={activeIndex}
          onNavigate={navigate}
          // 分享页把目录固定在视口最左侧；正文保持居中，与页头对齐
          className="md:fixed"
        />
      )}
      <article
        ref={bodyRef}
        className={
          immersive
            ? "studio-immersive-read mt-8"
            : "studio-root studio-theme-dark studio-read share-markdown-dark mt-8"
        }
        style={
          immersive
            ? style
            : { backgroundColor: "transparent", overflow: "visible" }
        }
      >
        <MarkdownRenderer content={content} />
      </article>
    </div>
  );
}
