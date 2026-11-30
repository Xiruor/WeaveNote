import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { requireAuth } from "@/lib/auth-utils";
import { prisma } from "@/lib/prisma";
import { NoteEditorHost } from "@/components/notes/note-editor-host";
import type { WritingMode } from "@/components/studio/editor-pane";
import { findIncompatibleSyntax } from "@/lib/studio/immersive-compat";
import {
  parseStudioPrefsCookie,
  resolveStudioTheme,
  STUDIO_PREFS_COOKIE,
} from "@/lib/studio/prefs-cookie";

// 笔记编辑器（沉浸模式）：服务端校验归属后把笔记交给编辑器宿主。
// 不存在 / 非本人的笔记一律 notFound，不泄露存在性。
export default async function NoteEditorPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string; writing?: string; focus?: string; panels?: string }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const user = await requireAuth();
  const note = await prisma.note.findFirst({
    where: { id, userId: user.id },
    select: { id: true, title: true, content: true },
  });
  if (!note) notFound();

  // 深链：?writing=immersive 沉浸式写作 / ?focus=1 专注模式
  // 笔记库卡片上的「沉浸创作」入口：/notes/[id]?writing=immersive&focus=1
  // 没有显式传参时，优先用 cookie（服务端可读）里的上次选择，让首帧就是最终样子；
  // 连 cookie 都没有（首次访问）才保持 undefined，交给客户端读 localStorage。
  const immersiveSafe = !findIncompatibleSyntax(note.content);
  const prefs = parseStudioPrefsCookie(
    (await cookies()).get(STUDIO_PREFS_COOKIE)?.value
  );
  const initialWritingMode: WritingMode | undefined =
    query.writing === "immersive" || query.view === "immersive"
      ? immersiveSafe
        ? "immersive"
        : undefined
      : query.writing === "markdown"
        ? "markdown"
        : prefs.writing && immersiveSafe
          ? prefs.writing
          : undefined;
  const focusFromQuery =
    query.focus === "1" || query.focus === "true" || query.view === "immersive";
  const initialFocusMode: boolean | undefined = focusFromQuery
    ? true
    : query.focus === "0" || query.focus === "false"
      ? false
      : prefs.focus;
  // panels=0 首次进入收起设置 / AI 面板；panels=1 强制展开（无视上次记忆）
  const initialPanelsHidden = query.panels === "0";
  const initialPanelsOpen = query.panels === "1";
  // 上次主题：笔记维度优先，其次全局最近主题
  const initialTheme = resolveStudioTheme(prefs, note.id);

  return (
    <NoteEditorHost
      note={note}
      initialWritingMode={initialWritingMode}
      initialFocusMode={initialFocusMode}
      initialTheme={initialTheme}
      initialPanelsHidden={initialPanelsHidden}
      initialPanelsOpen={initialPanelsOpen}
    />
  );
}
