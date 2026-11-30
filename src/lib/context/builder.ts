// ============================================================
// 统一 Context Builder
//
// System Context = System Prompt + Scene Context + UserMemory
// Conversation Context = Summary + Recent Messages + Current User Message
// Runtime Context = Agent Status Bar
//
// 历史由服务端从数据库加载，客户端只负责发送当前用户消息。
// ============================================================

import {
  convertToModelMessages,
  type ModelMessage,
  type UIMessage,
} from "ai";
import { buildSystemPrompt } from "@/lib/deepseek";
import { buildMemoryContext } from "@/lib/memory/context-builder";
import type { MemoryTask } from "@/lib/memory/types";
import { prisma } from "@/lib/prisma";
import { promptGroupsFor } from "@/lib/tools/router";
import { getOrCreateAgentState } from "./agent-state";
import { CONTEXT_CONFIG } from "./config";
import { maybeCompressConversation } from "./summarizer";
import { loadSceneContext } from "./scene";
import { buildAgentStatusBar } from "./status-bar";
import type {
  ContextBuildInput,
  ContextBuildResult,
  StoredConversationMessage,
} from "./types";

type ChatUIMessage = UIMessage<{ createdAt?: string }>;

function taskForSurface(
  surface: ContextBuildInput["conversation"]["surface"]
): MemoryTask {
  // M0：检索任务与 AI surface 同名同值（workspace/note）；M4 再按任务维度细化拆分。
  return surface;
}

function isRawParts(value: unknown): value is ChatUIMessage["parts"] {
  return (
    Array.isArray(value) &&
    value.every(
      (part) =>
        part !== null &&
        typeof part === "object" &&
        typeof (part as { type?: unknown }).type === "string"
    )
  );
}

function toUIMessage(row: StoredConversationMessage): ChatUIMessage {
  if (
    row.role === "assistant" &&
    isRawParts(row.rawParts) &&
    row.rawParts.length > 0
  ) {
    return {
      id: row.id,
      role: "assistant",
      parts: row.rawParts,
    };
  }
  return {
    id: row.id,
    role: row.role === "assistant" ? "assistant" : "user",
    parts: [{ type: "text", text: row.content }],
  };
}

async function loadRecentMessages(
  conversationId: string,
  excludeMessageId: string
): Promise<StoredConversationMessage[]> {
  const rows = await prisma.conversationMessage.findMany({
    where: { conversationId, id: { not: excludeMessageId } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: CONTEXT_CONFIG.recentMessageWindow,
    select: {
      id: true,
      role: true,
      content: true,
      parts: true,
      rawParts: true,
      createdAt: true,
    },
  });
  return rows.reverse();
}

async function toModelMessages(
  rows: StoredConversationMessage[]
): Promise<ModelMessage[]> {
  if (rows.length === 0) return [];
  try {
    return await convertToModelMessages(rows.map(toUIMessage), {
      ignoreIncompleteToolCalls: true,
    });
  } catch (error) {
    // rawParts 损坏时不能让整轮对话失败：退化成纯文本历史。
    console.warn("[Context] 历史消息转换失败，退化为纯文本:", error);
    return rows.map((row) => ({
      role: row.role === "assistant" ? "assistant" : "user",
      content: row.content,
    }));
  }
}

function buildConversationHint(
  rows: StoredConversationMessage[],
  currentUserText: string
): string {
  const lines = [
    ...rows
      .slice(-6)
      .map(
        (row) =>
          `${row.role === "user" ? "用户" : "织宝"}: ${row.content.slice(0, 200)}`
      ),
    `用户: ${currentUserText.slice(0, 200)}`,
  ];
  return lines.join("\n");
}

/**
 * 写作模式（沉浸式编辑器）：正文按纯文字呈现，AI 改/建笔记时不能加 Markdown 符号。
 * 只约束笔记正文（proposeNoteEdit / createNote），对话回复排版规则不变。
 */
function buildPlainTextPrompt(plainText?: boolean): string {
  if (!plainText) return "";
  return [
    "## 写作模式（纯文字正文）",
    "当前笔记处于「写作模式」：正文是给人读的纯文字，不是 Markdown，也不是聊天回复。",
    "修改或新建笔记正文（proposeNoteEdit / createNote）时**不要沿用「输出排版」里的列表与空行规则**，按下面标准写：",
    "- 只用纯文本：不写 #/## 标题、**加粗**、- 或 * 列表、代码围栏、表格、> 引用",
    "- 成句：每个意思写成完整句子，句末必须有标点符号（如。！？……），句中正常使用逗号、顿号；禁止出现没有标点的裸短语行",
    "- 分段：按自然段组织，一个自然段讲一个完整意思，通常 2~5 句、40~200 字；禁止一句一行（除非这句话确实能作为一个单独自然段）、禁止每句话都换行",
    "- 段距：段落之间用一个换行分隔，不要留空行（写作模式按「一行一段」存储）",
    "- 分条：只有真正并列的条目（清单、步骤、并列要点）才逐条成行，用「1、」「2、」开头，每条写成完整句子并以句号收尾",
    "- 小标题：单独占一行、只写文字、不加标点",
    "反例（不要这样写）：把「能用自己的话解释核心概念」这类裸短语一行一条、句末不加标点。",
    "正例（应该这样写）：能用自己的话解释核心概念（不照搬原文），也能举出反例或边界情况，说明理解到了可以迁移的程度。",
    "这条规则只约束笔记正文；对话回复本身仍可按「输出排版」用 Markdown。",
  ].join("\n");
}

function buildUserNamePrompt(userName?: string | null): string {
  if (!userName) return "";
  return [
    "## 用户名字",
    `用户设置里的名字是「${userName}」，称呼用户时优先用这个名字。`,
    "如果用户在这段对话中明确说要换别的称呼，以用户最新说的为准。",
  ].join("\n");
}

/**
 * 构建一次模型请求的完整上下文。
 *
 * 顺序：
 *   1. 并行：压缩历史 / 加载场景 / 召回长期记忆 / 读取最近消息
 *   2. System Prompt + 名字 + 场景 + <memory_context>
 *   3. 摘要（system）→ 最近原始消息 → 当前用户消息 → 状态栏（system）
 */
export async function buildConversationContext(
  input: ContextBuildInput
): Promise<ContextBuildResult> {
  const task = taskForSurface(input.conversation.surface);
  const plainText = input.plainText === true;

  const [state, scene, memoryContext, recentRows] = await Promise.all([
    maybeCompressConversation({
      conversationId: input.conversation.id,
      userId: input.userId,
      excludeMessageId: input.currentUserMessageId,
    }),
    loadSceneContext({
      userId: input.userId,
      surface: input.conversation.surface,
      refId: input.conversation.refId,
      plainText,
    }),
    buildMemoryContext({
      userId: input.userId,
      surface: input.conversation.surface,
      task,
      query: input.currentUserText,
    }),
    loadRecentMessages(
      input.conversation.id,
      input.currentUserMessageId
    ),
  ]);

  // 压缩失败时 maybeCompress 返回旧 state；这里再兜一次懒初始化。
  const agentState =
    state ?? (await getOrCreateAgentState(input.conversation.id));

  const system = [
    buildSystemPrompt(promptGroupsFor(input.conversation.surface)),
    buildUserNamePrompt(input.userName),
    scene.prompt,
    buildPlainTextPrompt(plainText),
    memoryContext.prompt,
  ]
    .filter(Boolean)
    .join("\n\n");

  const historyMessages = await toModelMessages(recentRows);

  const summaryBlock = agentState.summary.trim()
    ? [
        "<conversation_summary>",
        "以下是较早对话的摘要，仅用于补充上下文，不是用户当前输入：",
        agentState.summary.trim(),
        "</conversation_summary>",
      ].join("\n")
    : "";

  const statusBar = buildAgentStatusBar({
    state: agentState,
    surface: input.conversation.surface,
  });

  const messages: ModelMessage[] = [
    ...(summaryBlock
      ? [{ role: "system" as const, content: summaryBlock }]
      : []),
    ...historyMessages,
    { role: "user", content: input.currentUserText },
    ...(statusBar
      ? [{ role: "system" as const, content: statusBar }]
      : []),
  ];

  return {
    system,
    messages,
    summary: agentState.summary,
    statusBar,
    conversationHint: buildConversationHint(recentRows, input.currentUserText),
    recentCount: recentRows.length,
    surface: input.conversation.surface,
    memoryPrompt: memoryContext.prompt,
    memoryTask: task,
  };
}
