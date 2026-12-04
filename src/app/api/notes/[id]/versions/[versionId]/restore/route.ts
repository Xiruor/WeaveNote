import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { getAuthUser } from "@/lib/auth-utils";
import { prisma } from "@/lib/prisma";
import { indexNote } from "@/lib/notes/index-note";
import { makeSnippet } from "@/lib/notes/snippet";
import { revalidateTag } from "next/cache";
import { NOTES_LIST_TAG } from "@/lib/notes/list-cache";

// POST /api/notes/[id]/versions/[versionId]/restore
//
// 回滚到指定历史版本。事务里：
//   1. 校验笔记 / 版本归属
//   2. 先把「当前内容」补一条快照，回滚本身也可再撤销
//   3. 更新 Note（indexHash 置空，响应后 after() 重建语义索引）
export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ id: string; versionId: string }> }
) {
  try {
    const user = await getAuthUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id, versionId } = await context.params;

    const note = await prisma.note.findFirst({
      where: { id, userId: user.id },
      select: { id: true, title: true, content: true },
    });
    if (!note) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const version = await prisma.noteVersion.findFirst({
      where: { id: versionId, noteId: id, userId: user.id },
      select: { id: true, title: true, content: true },
    });
    if (!version) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const saved = await prisma.$transaction(async (tx) => {
      // 保留现稿：恢复后仍能再回到恢复前的状态
      await tx.noteVersion.create({
        data: {
          noteId: note.id,
          userId: user.id,
          title: note.title,
          content: note.content,
        },
      });

      return tx.note.update({
        where: { id: note.id },
        data: {
          title: version.title,
          content: version.content,
          snippet: makeSnippet(version.content),
          indexHash: null,
        },
        select: {
          id: true,
          title: true,
          content: true,
          folderId: true,
          pinned: true,
          updatedAt: true,
        },
      });
    });

    after(() => {
      void indexNote(note.id, user.id);
    });

    revalidateTag(NOTES_LIST_TAG, "max");

    return NextResponse.json({ note: saved });
  } catch (error) {
    console.error("Restore note version error:", error);
    return NextResponse.json(
      { error: "Failed to restore version" },
      { status: 500 }
    );
  }
}
