import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth-utils";
import { prisma } from "@/lib/prisma";
import { contentHash } from "@/lib/notes/index-note";

const PROPOSAL_STATUSES = ["pending", "accepted", "rejected", "stale"] as const;
type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

// GET /api/notes/[id]/proposals?status=pending
// 返回某篇笔记的修改提案。默认只返回 pending（内联 diff 在流结束后拉取用），
// status=all 返回全部（供历史查看）。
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

    // 归属校验：先确认笔记存在且属于当前用户（防越权列提案）
    const note = await prisma.note.findFirst({
      where: { id, userId: user.id },
      select: { id: true },
    });
    if (!note) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const rawStatus = request.nextUrl.searchParams.get("status") ?? "pending";
    const status: ProposalStatus | "all" =
      rawStatus === "all"
        ? "all"
        : (PROPOSAL_STATUSES as readonly string[]).includes(rawStatus)
          ? (rawStatus as ProposalStatus)
          : "pending";

    const proposals = await prisma.noteProposal.findMany({
      where: {
        noteId: id,
        userId: user.id,
        ...(status !== "all" ? { status } : {}),
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        noteId: true,
        newTitle: true,
        newContent: true,
        baseHash: true,
        reason: true,
        status: true,
        createdAt: true,
        decidedAt: true,
      },
    });

    return NextResponse.json({ proposals });
  } catch (error) {
    console.error("List note proposals error:", error);
    return NextResponse.json(
      { error: "Failed to list proposals" },
      { status: 500 }
    );
  }
}

// POST /api/notes/[id]/proposals — 用户主动生成提案（AI 回复里的「导入笔记」按钮）
// 与 Agent 的 proposeNoteEdit 落同一张表：baseHash 由服务端按当前正文计算，
// 真正落库仍要用户在编辑器内联 diff 上确认，走 apply 事务。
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
    const note = await prisma.note.findFirst({
      where: { id, userId: user.id },
      select: { id: true, content: true },
    });
    if (!note) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const body = await request.json();
    const newContent = typeof body.newContent === "string" ? body.newContent : "";
    if (!newContent.trim()) {
      return NextResponse.json({ error: "正文不能为空" }, { status: 400 });
    }

    const proposal = await prisma.noteProposal.create({
      data: {
        userId: user.id,
        noteId: id,
        conversationId: null,
        newContent,
        // 基准是「已落库正文」，应用时若用户已改过会被判 stale
        baseHash: contentHash(note.content),
        reason:
          typeof body.reason === "string" && body.reason.trim()
            ? body.reason.trim()
            : null,
        status: "pending",
      },
      select: {
        id: true,
        noteId: true,
        newTitle: true,
        newContent: true,
        baseHash: true,
        reason: true,
        status: true,
        createdAt: true,
      },
    });

    return NextResponse.json({ proposal }, { status: 201 });
  } catch (error) {
    console.error("Create note proposal error:", error);
    return NextResponse.json(
      { error: "Failed to create proposal" },
      { status: 500 }
    );
  }
}
