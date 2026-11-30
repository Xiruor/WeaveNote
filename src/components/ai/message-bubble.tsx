"use client";

import { Check, CircleNotch, WarningCircle } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { formatMessageTime } from "@/lib/datetime";
import { MarkdownRenderer } from "@/components/ai/markdown-renderer";
import {
  ToolCallBox,
  isToolFailed,
  isToolRunning,
  toolStepText,
  type ToolViewPart,
} from "@/components/ai/tool-call-box";
import { toolUi } from "@/lib/tools/tool-ui";
import { ThinkingStatus } from "@/components/ui/zhibao";
import type { ViewPart } from "@/lib/ai/parts";
import type { ChatMessage } from "@/types";

/**
 * 工具步骤的轻量内联样式（笔记侧栏用）。
 *
 * ToolCallBox 是给智能体页的深色场景写的（白字 + 折叠卡片），直接搬到会跟随
 * 主题变化的笔记面板里，在浅色主题下会看不清。这里改用 muted-foreground 等
 * 主题令牌，把每一次工具调用铺成一行「正在检索笔记… / 生成修改提案」，
 * 让用户实时看到 AI 正在做什么。
 *
 * 笔记助手面向普通用户，步骤里只保留动作名：摘要（可能是模型写的英文工具名、
 * 查询词）和错误原文（可能是接口报错）都不展示；内部记账类步骤（更新会话状态、
 * 回忆长期记忆）直接隐藏，避免出现看不懂的专业术语。
 */
const HIDDEN_INLINE_STEPS = new Set(["updateAgentState", "getMyMemories"]);

function ToolStepList({ parts }: { parts: ToolViewPart[] }) {
  const visible = parts.filter((part) => !HIDDEN_INLINE_STEPS.has(part.toolName));
  if (visible.length === 0) return null;

  return (
    <ol className="space-y-1">
      {visible.map((part, index) => {
        const failed = isToolFailed(part.state);
        const running = isToolRunning(part.state);
        return (
          <li
            key={part.toolCallId || index}
            className={cn(
              "flex items-center gap-1.5 text-[11.5px] leading-relaxed",
              failed ? "text-red-400/80" : "text-muted-foreground"
            )}
          >
            {running ? (
              <CircleNotch className="size-3 shrink-0 animate-spin" />
            ) : failed ? (
              <WarningCircle className="size-3 shrink-0" weight="fill" />
            ) : (
              <Check className="size-3 shrink-0" weight="bold" />
            )}
            <span
              className={cn(
                "shrink-0",
                !running && !failed && "opacity-75",
                toolUi(part.toolName).kind === "write" && !failed && "text-foreground/80"
              )}
            >
              {failed ? `${toolUi(part.toolName).label}失败` : toolStepText(part)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * 助手回复的正文。
 *
 * parts 与 content 是**并存**的两种表示，不是新旧替代：
 * - parts   结构化（text / tool），能渲染工具调用。智能体页走这条。
 * - content 纯文本。studio 面板仍走纯文本协议；2026-10 之前的存量对话也只有它。
 *
 * 有 parts 就按 parts 渲染，否则回落到把 content 当一段 Markdown——存量对话与
 * 未迁移的面板因此零改动继续可用。
 *
 * ⚠️ 工具框固定放在**最前面**，不按第一个工具调用出现的位置插。
 * 曾经试过「插在第一个 tool part 的位置」，结果是位置不稳定：空 text part 会被
 * 过滤掉，于是流式早期列表里只有 tool、框排第一；等文字内容到了，列表变成
 * [text, tool]，框就被挤到文字下面——生成过程中来回跳，看起来就是窗口抽搐。
 * 位置固定后，框只会在「第一次出现」时把正文下推一次。
 */
function MessageParts({
  parts,
  toolStyle,
}: {
  parts: readonly ViewPart[];
  toolStyle: "cards" | "inline";
}) {
  const toolParts = parts.filter((part): part is ToolViewPart => part.type === "tool");

  return (
    <div className="space-y-2">
      {toolParts.length > 0 ? (
        toolStyle === "inline" ? (
          <ToolStepList parts={toolParts} />
        ) : (
          <ToolCallBox parts={toolParts} />
        )
      ) : null}
      {parts.map((part, index) =>
        part.type === "text" ? (
          <MarkdownRenderer key={`t${index}`} content={part.text} />
        ) : null
      )}
    </div>
  );
}

export function MessageBubble({
  message,
  streaming = false,
  toolStyle = "cards",
}: {
  message: ChatMessage;
  /** 这条消息正在流式生成中（由 useChat 的 status 推出） */
  streaming?: boolean;
  /** 工具步骤的展示样式：智能体页用卡片，笔记侧栏用单行步骤 */
  toolStyle?: "cards" | "inline";
}) {
  const isUser = message.role === "user";
  const hasParts = !isUser && (message.parts?.length ?? 0) > 0;
  // 有 parts 时以「有没有文本」判断是否空转；没有 parts 时沿用原来的 content 判断
  const hasText = hasParts
    ? message.parts!.some((part) => part.type === "text" && part.text)
    : !!message.content;

  return (
    <div className={cn("flex", isUser ? "justify-end" : "justify-start")}>
      <div
        data-bubble={isUser ? "user" : "ai"}
        className={cn(
          "max-w-[80%] rounded-2xl border px-4 py-2.5 text-sm leading-relaxed",
          // break-words 是必须的：用户可能发来一长串不可断的内容（数字 / 英文 / URL），
          // 没有它就会按 min-content 撑开并溢出气泡（实测 200 个字符能让内容宽到 1658px）。
          // 气泡本身被 max-w-[80%] 约束住，所以断词规则一加上就能正常折行。
          "break-words",
          "backdrop-blur-xl",
          isUser
            ? "rounded-br-md border-primary/40 bg-primary text-primary-foreground shadow-[0_2px_12px_color-mix(in_oklab,var(--color-primary)_25%,transparent)]"
            : "rounded-bl-md border-white/10 bg-foreground/[0.06] text-foreground"
        )}
      >
        {isUser ? (
          <p className="whitespace-pre-wrap">{message.content}</p>
        ) : hasParts ? (
          <MessageParts parts={message.parts!} toolStyle={toolStyle} />
        ) : message.content ? (
          <MarkdownRenderer content={message.content} />
        ) : null}

        {/* 空转提示。有 parts 时只在「正在生成且还没有任何文字」时出现——
            工具卡片自己带转圈，再叠一个「思考中」就重复了；而全部工具跑完之后
            模型组织最终回答的那段时间，只剩一排打勾的卡片，没有它就看着像卡死。
            状态行始终保留在 DOM 里，只切 .is-on：流式片段不断到达时动画不会反复从头开始。 */}
        <ThinkingStatus
          active={!hasText && (!hasParts || streaming)}
          scale={0.1}
          className={hasParts ? "mt-2" : undefined}
        />

        <p className={cn("mt-1 text-[10px] opacity-55")}>
          {formatMessageTime(message.createdAt)}
        </p>
      </div>
    </div>
  );
}
