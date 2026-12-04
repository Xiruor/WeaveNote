import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";

/**
 * 笔记列表页数据的跨请求缓存。
 *
 * 列表页原先每次导航都直连数据库查 folders + notes（即使已瘦身到 snippet），
 * 本地连 Supabase 时每次仍有网络往返。这里用 unstable_cache 做短 TTL 缓存，
 * 配合写入口的 revalidateTag(NOTES_LIST_TAG) 失效，让「返回列表/刷新」在
 * 无写操作的窗口内命中缓存。
 *
 * 失效契约：所有改变笔记/文件夹数据的写入口，成功后必须
 *   revalidateTag(NOTES_LIST_TAG)
 * 否则会出现「改了、列表还旧」的割裂。
 */
export const NOTES_LIST_TAG = "notes-list";

export async function getNotesListData(userId: string) {
  return unstable_cache(
    async () => {
      const [folders, notes] = await Promise.all([
        prisma.folder.findMany({
          where: { userId },
          orderBy: { createdAt: "asc" },
          select: { id: true, name: true, parentId: true, createdAt: true },
        }),
        prisma.note.findMany({
          where: { userId },
          orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }],
          select: {
            id: true,
            title: true,
            folderId: true,
            pinned: true,
            updatedAt: true,
            snippet: true,
          },
        }),
      ]);
      return { folders, notes };
    },
    ["notes-list", userId],
    { revalidate: 10, tags: [NOTES_LIST_TAG] }
  )();
}
