import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth-utils";
import { prisma } from "@/lib/prisma";

// GET /api/notes/[id]/versions/[versionId]
// 单条版本完整内容（历史面板点开预览用）。
export async function GET(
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
      select: { id: true },
    });
    if (!note) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const version = await prisma.noteVersion.findFirst({
      where: { id: versionId, noteId: id, userId: user.id },
      select: { id: true, title: true, content: true, createdAt: true },
    });
    if (!version) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    return NextResponse.json({ version });
  } catch (error) {
    console.error("Get note version error:", error);
    return NextResponse.json(
      { error: "Failed to get version" },
      { status: 500 }
    );
  }
}
