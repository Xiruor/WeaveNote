import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { requireAuth } from "@/lib/auth-utils";
import { prisma } from "@/lib/prisma";
import { NoteEditorHost } from "@/components/notes/note-editor-host";
import type { WritingMode } from "@/components/studio/editor-pane";
import { findIncompatibleSyntax } from "@/lib/studio/immersive-compat";
import {
  parseStudioPrefsCookie,
  resolveStudioNotePrefs,
  STUDIO_PREFS_COOKIE,
} from "@/lib/studio/prefs-cookie";
import { DEFAULT_NOTE_THEMES } from "@/lib/notes/default-notes";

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
  const seeded = DEFAULT_NOTE_THEMES[note.title];
  const isDefaultNote = Boolean(seeded);
  // 这篇笔记自己的偏好（主题 / 模式 / 面板）；没记录过的字段回落到全局值
  const notePrefs = resolveStudioNotePrefs(prefs, note.id);

  // 显式深链优先（如笔记库卡片上的「沉浸创作」）
  const writingFromQuery: WritingMode | undefined =
    query.writing === "immersive" || query.view === "immersive"
      ? immersiveSafe
        ? "immersive"
        : undefined
      : query.writing === "markdown"
        ? "markdown"
        : undefined;
  // 默认笔记固定 Markdown 模式（不受「新建笔记默认写作模式」的记忆影响）
  const rememberedWriting = notePrefs.writing ?? prefs.writing;
  const initialWritingMode: WritingMode | undefined =
    writingFromQuery ??
    (isDefaultNote
      ? "markdown"
      : rememberedWriting && immersiveSafe
        ? rememberedWriting
        : undefined);
  const focusFromQuery =
    query.focus === "1" || query.focus === "true" || query.view === "immersive";
  const initialFocusMode: boolean | undefined = focusFromQuery
    ? true
    : query.focus === "0" || query.focus === "false"
      ? false
      : isDefaultNote
        ? true
        : (notePrefs.focus ?? prefs.focus);
  // panels=0 / 1 是显式覆盖（新建笔记）；否则按这篇笔记上次的面板状态，没记录则展开
  const panelsFromQuery =
    query.panels === "0" ? false : query.panels === "1" ? true : undefined;
  const initialOutlineOpen = panelsFromQuery ?? notePrefs.outline;
  const initialAiOpen = panelsFromQuery ?? notePrefs.ai;
  // 主题优先级：这篇笔记上次选的 > 默认笔记预设（配色 + 指定背景图）> 全局最近主题。
  // 预设要压过全局：否则老用户在同一浏览器里登录新账号时，会被上次的全局主题覆盖。
  const initialTheme =
    notePrefs.theme ??
    (seeded
      ? // 透明度给 30，useStudioTheme 会按套餐规整成雨林 90 / 冬日 50 / 暖云 70
        { preset: seeded.preset, opacity: 30, background: seeded.background }
      : prefs.global);

  return (
    <NoteEditorHost
      note={note}
      initialWritingMode={initialWritingMode}
      initialFocusMode={initialFocusMode}
      initialTheme={initialTheme}
      initialOutlineOpen={initialOutlineOpen}
      initialAiOpen={initialAiOpen}
      // 默认笔记的模式是强制预设，不能反过来覆盖其他笔记的「上次选择」
      persistInitialMode={!isDefaultNote}
    />
  );
}
