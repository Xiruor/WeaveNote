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
  /** 写作模式：沉浸式窄栏排版；否则 Markdown 阅读面板排版 */
  immersive: boolean;
}

const HEADING_SELECTOR = "h1,h2,h3,h4,h5,h6";

// 只读分享页正文：复用 Markdown 专注模式的细刻度目录。
// 目录条吸在视口左侧，悬停展开；正文标题在 DOM 中的顺序与 extractHeadings
// 一致，所以第 n 个标题就是目录第 n 项，不需要给标题补 id。
export function SharedNoteReader({
  content,
  immersive,
}: SharedNoteReaderProps) {
  const bodyRef = useRef<HTMLElement | null>(null);
  const headings = useMemo(() => extractHeadings(content), [content]);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  // 滚动高亮：取最后一个已滚过阈值线的标题。
  // 分享页正文在 .studio-scroll 容器内部滚动（窗口本身不滚），
  // 所以必须监听这个容器、并以它的上沿为基准量标题位置——参考编辑器阅读面板的目录联动。
  // 只听 window.scroll 的话事件永远不触发，高亮就会一直停在第一个标题。
  useEffect(() => {
    const root = bodyRef.current;
    if (!root || headings.length === 0) return;
    const scroller = root.closest<HTMLElement>(".studio-scroll");
    // 与页面顶部留出一点距离，避免刚滚到标题上沿就提前切换
    const threshold = 120;
    let frame = 0;

    const update = () => {
      frame = 0;
      const elements = root.querySelectorAll<HTMLElement>(HEADING_SELECTOR);
      if (elements.length === 0) {
        setActiveIndex(null);
        return;
      }
      const baseTop = scroller ? scroller.getBoundingClientRect().top : 0;
      let next: number | null = 0;
      elements.forEach((element, index) => {
        if (element.getBoundingClientRect().top - baseTop <= threshold) {
          next = index;
        }
      });
      // 第一个标题还没滚到阈值线时不点亮任何项，和编辑器一致
      if (
        next === 0 &&
        elements[0].getBoundingClientRect().top - baseTop > threshold
      ) {
        next = null;
      }
      setActiveIndex((prev) => (prev === next ? prev : next));
    };

    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };

    update();
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      scroller?.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [headings]);

  const navigate = useCallback(
    (heading: HeadingInfo) => {
      const root = bodyRef.current;
      if (!root) return;
      const index = headings.indexOf(heading);
      const element =
        root.querySelectorAll<HTMLElement>(HEADING_SELECTOR)[index];
      element?.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    [headings],
  );

  // 写作模式正文是「一行一段」的纯文本（toPlainText 落库时就是 \n 分隔）。
  // 不能交给 MarkdownRenderer：它开了 remarkBreaks，会把单个换行变成 <br>，
  // 整篇挤进一个 <p> —— 于是没有独立段落、首行缩进和段距也全丢了。
  // 这里按行拆成真正的 <p>，排版规则由编辑器那份 studio-immersive.css 接管。
  const paragraphs = useMemo(
    () =>
      content
        .replace(/\r\n/g, "\n")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    [content],
  );

  // 写作模式直接复用编辑器的排版结构：.studio-immersive 注入 --ie-* 变量，
  // .studio-immersive-inner 负责 54rem 栏宽 + 2rem 内边距，.ProseMirror 作为内容根。
  // 这样分享页与编辑器共用同一份 studio-immersive.css，字号 / 行高 / 缩进 / 栏宽天然一致。
  // 用编辑器默认偏好：19px / 行高 2.2 / 栏宽 54rem；分享页字体固定无衬线。
  const immersiveStyle = {
    "--ie-font-size": "19px",
    "--ie-line-height": "2.2",
    "--ie-measure": "54rem",
  } as CSSProperties;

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
      {immersive ? (
        <div
          className="studio-immersive studio-share-immersive"
          data-ie-font="sans"
          style={immersiveStyle}
        >
          <div className="studio-immersive-inner">
            <article ref={bodyRef} className="ProseMirror">
              {paragraphs.map((text, index) => (
                <p key={index}>{text}</p>
              ))}
            </article>
          </div>
        </div>
      ) : (
        <article
          ref={bodyRef}
          // 主题由页面根节点的 data-preset / studio-theme-* 提供，这里不再固定暗色
          className="studio-read mt-8"
        >
          <MarkdownRenderer content={content} />
        </article>
      )}
    </div>
  );
}
