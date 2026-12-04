import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, type CSSProperties } from "react";
import { Notebook, User } from "@phosphor-icons/react/dist/ssr";
import { prisma } from "@/lib/prisma";
import {
  DEFAULT_SHARE_THEME,
  isValidShareToken,
  normalizeShareMode,
  parseStoredShareTheme,
  sharePresetMeta,
  type ShareMode,
  type ShareTheme,
} from "@/lib/notes/share";
import { defaultSceneBackground } from "@/lib/scene-backgrounds";
import { countWords } from "@/lib/studio/word-count";
import { SharedNoteReader } from "@/components/notes/shared-note-reader";

// 公开只读分享页：/s/[token]
// 不经过 (dashboard)/(editor) 路由组，因此无需登录；只暴露 token 对应这一篇。
// React cache 让 generateMetadata 与页面正文共用同一次查询。

/**
 * 分享页沿用工作台的主题变量（`.studio-root[data-preset]`），
 * 但把 studio-read 依赖的旧 token 映射到预设变量上，
 * 这样 Markdown 正文在任意主题下都能取到正确的标题 / 链接 / 表格色。
 */
const readTokenAliases = {
  "--text-title": "var(--studio-heading)",
  "--theme-primary": "var(--studio-link)",
  "--theme-secondary-foreground": "var(--studio-text-muted)",
  "--surface-card-border": "var(--studio-border)",
  "--surface-input-bg": "var(--studio-code-inline-bg)",
  "--surface-darkglass-bg": "var(--studio-code-bg)",
  "--surface-metric-bg": "var(--studio-th-bg)",
} as CSSProperties;

interface SharedNote {
  title: string;
  content: string;
  updatedAt: Date;
  author: string;
  mode: ShareMode;
  /** 分享时的主题快照；老分享为 null */
  theme: ShareTheme | null;
}

const getSharedNote = cache(
  async (token: string): Promise<SharedNote | null> => {
    if (!isValidShareToken(token)) return null;
    const share = await prisma.noteShare.findUnique({
      where: { token },
      select: {
        mode: true,
        theme: true,
        user: { select: { name: true } },
        note: { select: { title: true, content: true, updatedAt: true } },
      },
    });
    if (!share) return null;
    return {
      title: share.note.title,
      content: share.note.content,
      updatedAt: share.note.updatedAt,
      author: share.user.name || "织念用户",
      mode: normalizeShareMode(share.mode),
      theme: parseStoredShareTheme(share.theme),
    };
  },
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  const note = await getSharedNote(token);
  if (!note) return { title: "分享不存在 · 织念" };
  return {
    title: `${note.title} · 织念`,
    description: "来自织念 WeaveNote 的只读分享",
  };
}

function formatUpdatedAt(date: Date): string {
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "long" }).format(date);
}

export default async function SharedNotePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const note = await getSharedNote(token);
  if (!note) notFound();

  const immersive = note.mode === "immersive";
  const words = immersive ? countWords(note.content) : 0;

  // 主题快照：老分享没有记录时沿用原来的暗色外观
  const theme = note.theme ?? DEFAULT_SHARE_THEME;
  const meta = sharePresetMeta(theme.preset);
  // 雨林 / 冬日 / 暖云 才带背景图；纯色套餐只用色板
  const background = meta.scene
    ? (theme.background ?? defaultSceneBackground(meta.scene))
    : null;
  const surfaceAlpha = meta.scene
    ? Math.min(1, Math.max(0, 1 - theme.opacity / 100))
    : 1;

  // 写作模式 + 纯色主题：复刻工作台的「书桌 + 一页纸」——
  // 根层铺书桌底色（--studio-desk-bg → base），正文包一层居中纸页（.studio-page）。
  // 场景主题没有纸页（desk/page 都是透明色），文字直接落在背景图上，不进这个分支。
  const paperMode = immersive && !background;

  const rootStyle = {
    ...readTokenAliases,
    ...(background ? { "--studio-bg-url": `url(${background})` } : {}),
    "--studio-surface-alpha": `${surfaceAlpha}`,
    // 场景套餐交给背景图 + 遮罩；纯色写作模式铺书桌色；纯色 Markdown 模式铺画布色
    backgroundColor: background
      ? "#050505"
      : paperMode
        ? "var(--studio-desk-bg, var(--studio-base))"
        : "var(--studio-canvas-bg, var(--studio-base))",
  } as CSSProperties;

  return (
    <div
      className={`studio-root studio-theme-${meta.theme} relative flex h-[100dvh] flex-col overflow-hidden`}
      data-preset={theme.preset}
      style={rootStyle}
    >
      {/* 背景层固定在视口：长笔记滚动时背景不跟着拉伸。遮罩只用来压暗照片，
          纯色套餐不叠加，直接露出画布底色 */}
      {background && (
        <>
          <div className="studio-bg-layer" style={{ position: "fixed" }} />
          <div className="studio-surface-mask" style={{ position: "fixed" }} />
        </>
      )}

      <header
        className="relative z-30 shrink-0 border-b backdrop-blur-md"
        style={{
          borderColor: "var(--studio-border)",
          backgroundColor:
            "color-mix(in srgb, var(--studio-base) 85%, transparent)",
        }}
      >
        <div
          className={`mx-auto flex h-14 w-full items-center justify-between px-4 sm:px-6 ${
            immersive ? "max-w-[58rem]" : "max-w-4xl"
          }`}
        >
          <Link
            href="/"
            className="flex items-center gap-2 text-sm font-semibold"
            style={{ color: "var(--studio-text)" }}
          >
            <Notebook className="size-4" weight="duotone" />
            织念 WeaveNote
          </Link>
          <span
            className="rounded-full border px-2.5 py-1 text-[11px]"
            style={{
              borderColor: "var(--studio-border)",
              color: "var(--studio-text-muted)",
            }}
          >
            只读分享
          </span>
        </div>
      </header>

      {/* 正文滚动层：复用工作台 .studio-scroll 的细滚动条，观感与编辑器一致 */}
      <div className="studio-scroll relative z-10 flex-1 overflow-y-auto">
        <main
          className={
            immersive
              ? "mx-auto w-full max-w-[58rem] pb-24 pt-8 sm:pt-10"
              : "mx-auto w-full max-w-4xl px-5 pb-24 pt-10 sm:px-6 sm:pt-14"
          }
        >
          {/* 纯色写作模式：复用工作台 .studio-page 的纸页底色与阴影；其余模式这层是无样式 div */}
          <div
            className={
              paperMode
                ? "studio-page min-h-[calc(100dvh-9rem)] w-full pb-12 pt-8 sm:pt-10"
                : undefined
            }
          >
            {/* 写作模式用与编辑器一致的 54rem 栏 + 2rem 内边距，标题与正文左缘对齐 */}
            <div
              className={
                immersive
                  ? "mx-auto w-full max-w-[54rem] px-8"
                  : "mx-auto max-w-3xl"
              }
            >
              {/* 笔记信息区：标题 / 作者 / 更新时间 / 字数（写作模式） */}
              <div>
                <h1
                  className="text-2xl font-bold leading-snug sm:text-3xl"
                  style={{ color: "var(--studio-heading)" }}
                >
                  {note.title}
                </h1>
                <div
                  className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs"
                  style={{ color: "var(--studio-text-muted)" }}
                >
                  <span className="inline-flex items-center gap-1">
                    <User className="size-3.5" />
                    {note.author}
                  </span>
                  <span>更新于 {formatUpdatedAt(note.updatedAt)}</span>
                  {immersive && <span>{words} 字</span>}
                </div>
                <div
                  className="mt-6 h-px w-full"
                  style={{ backgroundColor: "var(--studio-border)" }}
                />
              </div>

              {note.content.trim() ? (
                <SharedNoteReader
                  content={note.content}
                  immersive={immersive}
                />
              ) : (
                <p
                  className="mt-8 text-sm"
                  style={{ color: "var(--studio-text-muted)" }}
                >
                  这篇笔记还没有内容。
                </p>
              )}
            </div>

            <p
              className="mt-16 text-center text-xs"
              style={{ color: "var(--studio-text-muted)" }}
            >
              由{" "}
              <Link
                href="/"
                className="underline underline-offset-2"
                style={{ color: "var(--studio-text)" }}
              >
                织念 WeaveNote
              </Link>{" "}
              分享
            </p>
          </div>
        </main>
      </div>
    </div>
  );
}
