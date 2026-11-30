import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth-utils";
import { prisma } from "@/lib/prisma";
import { generateShareToken, normalizeShareMode } from "@/lib/notes/share";

// /api/notes/[id]/share
//   GET    当前分享状态（未分享返回 null）
//   POST   创建（已有则复用）
//   DELETE 取消分享
// 均要求登录且是笔记归属者；token 公开只在 /s/[token] 使用。

async function findOwnedNote(noteId: string, userId: string) {
  return prisma.note.findFirst({
    where: { id: noteId, userId },
    select: { id: true },
  });
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getAuthUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const note = await findOwnedNote(id, user.id);
    if (!note) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const share = await prisma.noteShare.findFirst({
      where: { noteId: id, userId: user.id },
      orderBy: { createdAt: "desc" },
      select: { token: true, mode: true, createdAt: true },
    });

    return NextResponse.json({ share: share ?? null });
  } catch (error) {
    console.error("Get note share error:", error);
    return NextResponse.json(
      { error: "Failed to get share" },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getAuthUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const note = await findOwnedNote(id, user.id);
    if (!note) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const body = await request.json().catch(() => ({}));
    const mode = normalizeShareMode(body.mode);

    const existing = await prisma.noteShare.findFirst({
      where: { noteId: id, userId: user.id },
      orderBy: { createdAt: "desc" },
      select: { id: true, token: true, mode: true, createdAt: true },
    });
    if (existing) {
      // 已有链接时同步排版模式（笔记换了写作模式，重新打开弹窗即刷新分享页样式）
      if (existing.mode !== mode) {
        const updated = await prisma.noteShare.update({
          where: { id: existing.id },
          data: { mode },
          select: { token: true, mode: true, createdAt: true },
        });
        return NextResponse.json({ share: updated });
      }
      return NextResponse.json({
        share: { token: existing.token, mode: existing.mode, createdAt: existing.createdAt },
      });
    }

    const share = await prisma.noteShare.create({
      data: {
        noteId: id,
        userId: user.id,
        token: generateShareToken(),
        mode,
      },
      select: { token: true, mode: true, createdAt: true },
    });

    return NextResponse.json({ share });
  } catch (error) {
    console.error("Create note share error:", error);
    return NextResponse.json(
      { error: "Failed to create share" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getAuthUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const note = await findOwnedNote(id, user.id);
    if (!note) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    await prisma.noteShare.deleteMany({
      where: { noteId: id, userId: user.id },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Delete note share error:", error);
    return NextResponse.json(
      { error: "Failed to delete share" },
      { status: 500 }
    );
  }
}
