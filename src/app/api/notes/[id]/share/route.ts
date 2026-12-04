import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth-utils";
import { prisma } from "@/lib/prisma";
import {
  generateShareToken,
  normalizeShareMode,
  normalizeShareTheme,
  parseStoredShareTheme,
} from "@/lib/notes/share";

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
      select: { token: true, mode: true, theme: true, createdAt: true },
    });

    return NextResponse.json({
      share: share
        ? { ...share, theme: parseStoredShareTheme(share.theme) }
        : null,
    });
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
    const theme = normalizeShareTheme(body.theme);
    // 没带主题（老客户端 / 读取时）就不动已存的快照，避免把主题冲成空
    const themeJson = theme ? JSON.stringify(theme) : undefined;

    const existing = await prisma.noteShare.findFirst({
      where: { noteId: id, userId: user.id },
      orderBy: { createdAt: "desc" },
      select: { id: true, token: true, mode: true, theme: true, createdAt: true },
    });
    if (existing) {
      // 已有链接时刷新排版与主题快照（重新打开弹窗分享 = 按当前样式重新快照）
      const nextTheme = themeJson ?? existing.theme;
      if (existing.mode !== mode || existing.theme !== nextTheme) {
        const updated = await prisma.noteShare.update({
          where: { id: existing.id },
          data: { mode, ...(themeJson ? { theme: themeJson } : {}) },
          select: { token: true, mode: true, theme: true, createdAt: true },
        });
        return NextResponse.json({
          share: { ...updated, theme: parseStoredShareTheme(updated.theme) },
        });
      }
      return NextResponse.json({
        share: {
          token: existing.token,
          mode: existing.mode,
          theme: parseStoredShareTheme(existing.theme),
          createdAt: existing.createdAt,
        },
      });
    }

    const share = await prisma.noteShare.create({
      data: {
        noteId: id,
        userId: user.id,
        token: generateShareToken(),
        mode,
        ...(themeJson ? { theme: themeJson } : {}),
      },
      select: { token: true, mode: true, theme: true, createdAt: true },
    });

    return NextResponse.json({
      share: { ...share, theme: parseStoredShareTheme(share.theme) },
    });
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
