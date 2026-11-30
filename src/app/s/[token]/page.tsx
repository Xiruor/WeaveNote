import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, type CSSProperties } from "react";
import { Notebook, User } from "@phosphor-icons/react/dist/ssr";
import { prisma } from "@/lib/prisma";
import {
  isValidShareToken,
  normalizeShareMode,
  type ShareMode,
} from "@/lib/notes/share";
import { countWords } from "@/lib/studio/word-count";
import { SharedNoteReader } from "@/components/notes/shared-note-reader";

// 公开只读分享页：/s/[token]
// 不经过 (dashboard)/(editor) 路由组，因此无需登录；只暴露 token 对应这一篇。
// React cache 让 generateMetadata 与页面正文共用同一次查询。

// 固定使用笔记编辑器的 dark-pure 主题变量（纯黑灰白系，和暗色工作台一致）。
// 避免引入 studio-root 的 isolation/overflow 等布局副作用，这里只把变量平铺出来。
const markdownThemeStyle = {
  backgroundColor: "#121212",
  overflow: "visible",
  color: "#e8e8e8",
  "--foreground": "#e8e8e8",
  "--muted-foreground": "#888888",
  "--background": "#121212",
  "--primary": "#e0e0e0",
  "--primary-foreground": "#1a1a1a",
  "--border": "rgba(255, 255, 255, 0.08)",
  "--studio-text": "#e8e8e8",
  "--studio-text-muted": "#888888",
  "--studio-heading": "#ffffff",
  "--studio-link": "#c0c0c0",
  "--studio-mark-bg": "rgba(192, 192, 192, 0.35)",
  "--studio-mark-fg": "#ffffff",
  "--studio-quote-bg": "rgba(255, 255, 255, 0.04)",
  "--studio-quote-border": "rgba(255, 255, 255, 0.2)",
  "--studio-border": "rgba(255, 255, 255, 0.08)",
  "--studio-hr": "rgba(255, 255, 255, 0.08)",
  "--studio-th-bg": "rgba(255, 255, 255, 0.03)",
  "--studio-code-bg": "#0c0c0c",
  "--studio-code-text": "#d4d4d4",
  "--studio-code-inline-bg": "rgba(255, 255, 255, 0.08)",
  "--studio-code-inline-text": "#cccccc",
} as CSSProperties;

interface SharedNote {
  title: string;
  content: string;
  updatedAt: Date;
  author: string;
  mode: ShareMode;
}

const getSharedNote = cache(async (token: string): Promise<SharedNote | null> => {
  if (!isValidShareToken(token)) return null;
  const share = await prisma.noteShare.findUnique({
    where: { token },
    select: {
      mode: true,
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
  };
});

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

  return (
    <div className="min-h-[100dvh] bg-[#121212] pb-24 text-[#e8e8e8]">
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#121212]/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-4xl items-center justify-between px-4 sm:px-6">
          <Link
            href="/"
            className="flex items-center gap-2 text-sm font-semibold text-[#e8e8e8]"
          >
            <Notebook className="size-4" weight="duotone" />
            织念 WeaveNote
          </Link>
          <span className="rounded-full border border-white/15 px-2.5 py-1 text-[11px] text-[#888888]">
            只读分享
          </span>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl px-5 pt-10 sm:px-6 sm:pt-14">
        <div className={immersive ? "mx-auto max-w-[54rem]" : "mx-auto max-w-3xl"}>
          {/* 笔记信息区：标题 / 作者 / 更新时间 / 字数（写作模式） */}
          <div>
            <h1 className="text-2xl font-bold leading-snug text-white sm:text-3xl">
              {note.title}
            </h1>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#888888]">
              <span className="inline-flex items-center gap-1">
                <User className="size-3.5" />
                {note.author}
              </span>
              <span>更新于 {formatUpdatedAt(note.updatedAt)}</span>
              {immersive && <span>{words} 字</span>}
            </div>
            <div className="mt-6 h-px w-full bg-white/10" />
          </div>

          {note.content.trim() ? (
            <SharedNoteReader
              content={note.content}
              immersive={immersive}
              style={markdownThemeStyle}
            />
          ) : (
            <p className="mt-8 text-sm text-[#888888]">
              这篇笔记还没有内容。
            </p>
          )}
        </div>

        <p className="mt-16 text-center text-xs text-[#888888]">
          由{" "}
          <Link href="/" className="underline underline-offset-2 hover:text-[#e8e8e8]">
            织念 WeaveNote
          </Link>{" "}
          分享
        </p>
      </main>
    </div>
  );
}
