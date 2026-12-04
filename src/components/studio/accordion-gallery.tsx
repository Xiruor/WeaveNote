"use client";

import { useRef, useEffect, useState, useCallback } from "react";
import { gsap } from "gsap";

import "@/styles/accordion-gallery.css";

export interface GalleryItem {
  image: string;
  label?: string;
  value?: string;
  alt?: string;
}

interface AccordionGalleryProps {
  items: GalleryItem[];
  defaultIndex?: number;
  activeIndex?: number;
  /** 当前正在使用那张预览图的下标——只有它显示可点击光标和「点击切换背景图」的 tooltip；-1 表示全部不显示 */
  activeCursorIndex?: number;
  onSelect?: (index: number, item: GalleryItem) => void;
  accentColor?: string;
  overlayColor?: string;
  textColor?: string;
  grayscale?: boolean;
  /** 未选中的卡片是否压暗（false = 全部保持原亮度，只做展开动画） */
  dimInactive?: boolean;
  showLabels?: boolean;
  duration?: number;
  ease?: string;
  parallax?: number;
  tilt?: number;
  stagger?: number;
  trigger?: "hover" | "click";
  height?: number;
  gap?: number;
  radius?: number;
  expandRatio?: number;
  className?: string;
}

const AccordionGallery = ({
  items,
  defaultIndex = 0,
  activeIndex: controlledActive,
  activeCursorIndex,
  onSelect,
  accentColor = "#ffffff",
  overlayColor = "#060010",
  textColor = "#ffffff",
  height = 180,
  gap = 8,
  radius = 12,
  expandRatio = 0.52,
  duration = 0.5,
  ease = "power3.out",
  parallax = 0.4,
  tilt = 6,
  stagger = 0.05,
  trigger = "hover",
  showLabels = true,
  grayscale = true,
  dimInactive = true,
  className = "",
}: AccordionGalleryProps) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const mediaRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const textRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const tlRef = useRef<gsap.core.Timeline | null>(null);
  const firstRunRef = useRef(true);
  const mediaSizeRef = useRef(200);

  const count = items.length;
  const [internalActive, setInternalActive] = useState(
    Math.min(Math.max(defaultIndex, 0), count - 1)
  );
  const [hoverActive, setHoverActive] = useState<number | null>(null);
  const baseActive = controlledActive !== undefined ? controlledActive : internalActive;
  // 当 activeIndex = -1（比如纯色主题，没有任何场景卡被选中）时，
  // 所有卡片都保持原样亮度——不做 grayscale 和 dim 动画
  const hasSelection = baseActive >= 0;
  const active = hoverActive !== null ? hoverActive : baseActive;

  const prefersReduced =
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false;

  const applyLayout = useCallback(
    (animate: boolean) => {
      const panels = panelRefs.current;
      if (!panels.length) return;

      const r = Math.min(Math.max(expandRatio, 0.2), 0.9);
      const grow = count > 1 ? (r * (count - 1)) / (1 - r) : 1;
      const mediaSize = mediaSizeRef.current;

      tlRef.current?.kill();
      const dur = animate && !prefersReduced ? duration : 0;
      const tl = gsap.timeline();

      panels.forEach((panel, i) => {
        if (!panel) return;
        const isActive = i === active;
        const media = mediaRefs.current[i];
        const bar = barRefs.current[i];
        const text = textRefs.current[i];

        const rot = isActive ? 0 : i < active ? tilt : -tilt;

        tl.to(
          panel,
          { flexGrow: isActive ? grow : 1, rotateY: rot, duration: dur, ease },
          0
        );

        if (media) {
          const drift = Math.max(-1.5, Math.min(1.5, active - i));
          const shift = drift * parallax * mediaSize * 0.06;
          // 只有「已选中且允许压暗」时才降低未选中卡片的亮度
          const faded = hasSelection && !isActive && dimInactive;
          const gray = faded && grayscale ? 1 : 0;
          const dim = faded ? 0.4 : 0;
          tl.to(
            media,
            {
              xPercent: -50,
              yPercent: -50,
              x: isActive ? 0 : shift,
              "--ag-gray": gray,
              "--ag-dim": dim,
              duration: dur,
              ease,
            },
            0
          );
        }

        if (showLabels && bar && text) {
          if (isActive) {
            tl.to(
              [bar, text],
              { opacity: 1, x: 0, duration: dur, ease, stagger: prefersReduced ? 0 : stagger },
              0
            );
          } else {
            tl.to([bar, text], { opacity: 0, x: -10, duration: dur * 0.6, ease }, 0);
          }
        }
      });

      tlRef.current = tl;
    },
    [active, count, expandRatio, duration, ease, tilt, parallax, grayscale, dimInactive, showLabels, stagger, prefersReduced]
  );

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      const total = rect.width;
      const usable = Math.max(total - gap * (count - 1), 80);
      const size = Math.max(100, usable * Math.min(Math.max(expandRatio, 0.2), 0.9) * 1.15);
      mediaSizeRef.current = size;
      el.style.setProperty("--ag-media-size", `${size}px`);
      applyLayout(!firstRunRef.current);
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [applyLayout, gap, count, expandRatio]);

  useEffect(() => {
    applyLayout(!firstRunRef.current);
    firstRunRef.current = false;
  }, [applyLayout]);

  useEffect(
    () => () => {
      tlRef.current?.kill();
    },
    []
  );

  const handleEnter = (i: number) => {
    if (trigger === "hover") setHoverActive(i);
  };

  const handleLeave = () => {
    setHoverActive(null);
  };

  const handleClick = (i: number) => {
    if (controlledActive === undefined) setInternalActive(i);
    setHoverActive(null);
    onSelect?.(i, items[i]);
  };

  const handleKeyDown = (i: number, e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      const next = (i + 1) % count;
      if (controlledActive === undefined) setInternalActive(next);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      const prev = (i - 1 + count) % count;
      if (controlledActive === undefined) setInternalActive(prev);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handleClick(i);
    }
  };

  return (
    <div
      ref={rootRef}
      className={`accordion-gallery${className ? ` ${className}` : ""}`}
      style={{
        "--ag-accent": accentColor,
        "--ag-overlay": overlayColor,
        "--ag-text": textColor,
        "--ag-gap": `${gap}px`,
        "--ag-radius": `${radius}px`,
        height: `${height}px`,
      } as React.CSSProperties}
      role="list"
      aria-label="背景切换"
      onMouseLeave={handleLeave}
    >
      {items.map((item, i) => {
        const isActive = i === active;
        const hasCursor = activeCursorIndex !== undefined && i === activeCursorIndex;
        return (
          <button
            key={i}
            ref={(el) => { panelRefs.current[i] = el; }}
            className={`ag-panel${isActive ? " ag-panel--active" : ""}${hasCursor ? " ag-panel--cursor" : ""}`}
            style={{ borderRadius: `${radius}px` }}
            onClick={() => handleClick(i)}
            onMouseEnter={() => handleEnter(i)}
            onFocus={() => handleEnter(i)}
            onKeyDown={(e) => handleKeyDown(i, e)}
            role="listitem"
            tabIndex={0}
            aria-current={isActive ? "true" : undefined}
            aria-label={item.label}
            title={hasCursor ? "点击切换背景图" : undefined}
            type="button"
          >
            <span className="ag-panel__frame">
              <span className="ag-panel__media" ref={(el) => { mediaRefs.current[i] = el; }}>
                <img src={item.image} alt={item.alt || item.label || ""} draggable="false" />
              </span>
              <span className="ag-panel__overlay" aria-hidden="true" />
            </span>
            {showLabels && (
              <span className="ag-panel__label" aria-hidden="true">
                <span className="ag-panel__bar" ref={(el) => { barRefs.current[i] = el; }} />
                <span className="ag-panel__text" ref={(el) => { textRefs.current[i] = el; }}>
                  {item.label}
                </span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

export default AccordionGallery;
