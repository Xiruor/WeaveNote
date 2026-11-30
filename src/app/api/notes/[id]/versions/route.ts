import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth-utils";
import { prisma } from "@/lib/prisma";

// GET /api/notes/[id]/versions?limit=30
// 返回版本元数据（不含正文），按时间倒序。正文走 [versionId] 单条接口预览，
// 避免列表一次性传输几十份全文。
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getAuthUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const note = await prisma.note.findFirst({
      where: { id, userId: user.id },
      select: { id: true },
    });
    if (!note) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const limitParam = new URL(request.url).searchParams.get("limit");
    const rawLimit = limitParam === null ? NaN : Number(limitParam);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(Math.floor(rawLimit), 1), 50)
      : 30;

    const versions = await prisma.noteVersion.findMany({
      where: { noteId: id, userId: user.id },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: { id: true, title: true, content: true, createdAt: true },
    });

    return NextResponse.json({
      versions: versions.map((version) => ({
        id: version.id,
        title: version.title,
        createdAt: version.createdAt,
        length: version.content.length,
      })),
    });
  } catch (error) {
    console.error("List note versions error:", error);
    return NextResponse.json(
      { error: "Failed to list versions" },
      { status: 500 }
    );
  }
}
