"use client";

import type { HeadingInfo } from "@/lib/studio/outline";
import { cn } from "@/lib/utils";

interface FocusOutlineProps {
  headings: HeadingInfo[];
  activeIndex: number | null;
  onNavigate: (heading: HeadingInfo) => void;
  /** 追加定位类：分享页把目录固定在视口左侧，编辑器内保持绝对定位 */
  className?: string;
}

/**
 * 专注模式下的简化目录：
 * 收起时是贴着正文左侧的一条细刻度轨（按标题层级缩进 / 长短），
 * 鼠标悬停时展开成完整目录，点击跳到对应章节。
 * 只在 markdown 专注态且正文有标题时挂载。
 */
export function FocusOutline({
  headings,
  activeIndex,
  onNavigate,
  className,
}: FocusOutlineProps) {
  return (
    <div
      className={cn(
        "group absolute left-0 top-1/2 z-30 hidden -translate-y-1/2 md:block",
        className
      )}
    >
      {/* 收起态：细刻度，层级越深越短 */}
      <div className="flex max-h-[60vh] w-5 flex-col items-start gap-2 overflow-hidden py-4 pl-2.5 transition-opacity duration-150 group-hover:pointer-events-none group-hover:opacity-0">
        {headings.map((heading, index) => (
          <span
            key={index}
            style={{
              marginLeft: (heading.level - 1) * 3,
              width: 14 - Math.min(heading.level - 1, 3) * 2,
            }}
            className={cn(
              "h-0.5 shrink-0 rounded-full transition-colors",
              activeIndex === index ? "bg-primary" : "bg-foreground/25"
            )}
          />
        ))}
      </div>

      {/* 悬停展开：完整目录 */}
      <div className="pointer-events-none absolute left-0 top-1/2 flex max-h-[70vh] w-60 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-foreground/10 bg-background/95 opacity-0 shadow-xl backdrop-blur-xl transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100">
        <p className="px-4 pb-1.5 pt-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          目录
        </p>
        <div className="studio-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2.5">
          <ul className="flex flex-col gap-px">
            {headings.map((heading, index) => (
              <li key={index}>
                <button
                  type="button"
                  onClick={() => onNavigate(heading)}
                  title={heading.text}
                  className={cn(
                    "w-full rounded-md border-l-2 py-1.5 pr-2 text-left text-[11px] leading-snug transition-colors",
                    activeIndex === index
                      ? "border-primary bg-primary/10 font-medium text-primary"
                      : "border-transparent text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                  )}
                  style={{ paddingLeft: `${10 + (heading.level - 1) * 12}px` }}
                >
                  <span className="line-clamp-2">{heading.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
