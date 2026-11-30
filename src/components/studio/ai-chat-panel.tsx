"use client";

import { useEffect, useMemo, useRef, useState, type ElementRef } from "react";
import { ArrowsInSimple, ArrowsOutSimple, PaperPlaneTilt, Plus, Quotes, Sparkle, Stop, X } from "@phosphor-icons/react";
import { toast } from "sonner";
import { DefaultChatTransport } from "ai";
import { useChat } from "@ai-sdk/react";
import { MessageBubble } from "@/components/ai/message-bubble";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { Zhibao } from "@/components/ui/zhibao";
import { readableAIError } from "@/lib/ai-error";
import {
  isViewParts,
  partsText,
  toViewParts,
  type ChatUIMessage,
} from "@/lib/ai/parts";
import type { ChatMessage } from "@/types";

// ============================================================
// 笔记编辑器右侧 AI 对话面板（M1）
// · 对话归属记在服务端 conversation.surface="note" + refId=noteId，
//   发送时带 surface/refId，正文由服务端 Context Builder 注入
//   （scene.ts），浏览器不再携带文档内容
// · 走 UI Message 协议：工具调用（检索 / 读取 / 生成修改提案）会实时
//   以步骤形式出现在气泡里，用户能看到 AI 正在做什么
// · proposeNoteEdit 成功的瞬间就通知外层拉取 pending 提案，diff 不必等
//   整轮回答结束才出现
// ============================================================

/**
 * 空态快捷提示词（笔记工作台）。
 * 旧版按 plan/doc 给两套、文案互相串场；M1 裁掉旧工作台后只剩笔记一套，
 * 引导语对齐「AI 直接改笔记」的使用方式。
 */
const NOTE_QUICK_PROMPTS = [
  "把这篇笔记的结构理得更清楚",
  "帮我把这段内容展开得更详细",
  "根据这篇笔记出几道自测题",
];

function quickPromptsFor(): string[] {
  return NOTE_QUICK_PROMPTS;
}

/**
 * 模型「声称已经改好」的措辞。真生成了提案时工具步骤一定在 parts 里；
 * 没有步骤却出现这些字眼，就是模型在编（用户会找不到 diff），提示重试。
 *
 * 除了「已生成提案」，还要覆盖口语化的说法：「已生成了扩写建议」「请在正文区
 * 查看」「主要改动：…」——模型只写一段改动说明、完全没调工具时，就是这套话术。
 */
const PROPOSAL_CLAIM_RE =
  /(?:已|己)(?:经)?(?:为你|帮你)?(?:生成|创建|准备好|完成|补充|增加|添加|更新|修改|改写|整理|润色|扩充|扩写|调整|删除)(?:了)?[^。\n]{0,16}(?:建议|提案|正文|笔记|内容|段落|结构|版本|清单)|(?:请在|可在|去)正文区(?:查看|确认|应用)|(?:主要改动|改动如下|修改如下|改动清单)[：:]/;

/**
 * 改完笔记后的固定回复。模型有时会把「已生成修改建议」说两遍，或者附上一长串
 * 「主要改动」清单；这里以工具结果为准做一次收敛：只要这轮真的生成了提案，
 * 展示的正文就只保留这一句。
 */
const FIXED_EDIT_REPLY = "已生成修改建议，请在正文区确认。";

function normalizeEditReply(message: ChatMessage): ChatMessage {
  if (message.role !== "assistant" || !message.parts?.length) return message;
  const proposed = message.parts.some(
    (part) =>
      part.type === "tool" &&
      part.toolName === "proposeNoteEdit" &&
      part.state === "output-available"
  );
  if (!proposed) return message;
  return {
    ...message,
    content: FIXED_EDIT_REPLY,
    parts: [
      ...message.parts.filter((part) => part.type === "tool"),
      { type: "text", text: FIXED_EDIT_REPLY },
    ],
  };
}

/** /api/conversations/[id] 返回的一条消息（Prisma 行原样） */
interface MessageDTO {
  id: string;
  role: string;
  content: string;
  parts?: unknown;
  createdAt: string;
}

/** 随每次请求递给 transport 的额外字段 */
interface ChatRequestBody {
  conversationId?: string;
  surface?: string;
  refId?: string;
  plainText?: boolean;
}

/**
 * 一段对话归属哪个工作台的哪个对象。
 * 抽成具名类型是为了让 MarkdownStudio 与面板共用同一份定义——
 * 之前两边各写一遍字面量类型，`kind` 从 Record<string,string> 取出来是 string，
 * 不做这层收窄就传不进来（类型检查会拦下）。
 */
export interface AiChatThread {
  surface: "note";
  refId: string;
}

interface AiChatPanelProps {
  /** 额外上下文（如 { kind: "note", refId }） */
  context?: Record<string, string>;
  /** AI 流结束后触发（外层拉取最新文档 / pending 提案） */
  onStreamEnd?: (info?: { claimedProposalWithoutTool?: boolean }) => void;
  /** 当前引用的选中文字（显示为引用条，发送时拼入消息） */
  quote?: string | null;
  /** 清除引用 */
  onClearQuote?: () => void;
  /**
   * 这段对话归属哪个工作台的哪个对象（文档 / 计划）。
   *
   * 以前这里是 storageKey，靠浏览器 localStorage 记住「这篇文档对应哪条对话」——
   * 换设备 / 清缓存就断，点「新对话」还会把上一条变成谁也够不着的孤儿。
   * 现在归属关系落在服务端的 conversation.surface + refId 上，面板每次挂载
   * 直接问服务端要，浏览器不留任何状态。
   */
  thread?: AiChatThread;
  /** 对话面板是否处于拉宽状态（顶部按钮切换） */
  aiExpanded?: boolean;
  /** 切换拉宽/收起 */
  onToggleAiExpanded?: () => void;
  /** 外层 studio-root 元素：把对话框挂入其 DOM 树内以继承主题 CSS 变量 */
  studioRoot?: HTMLElement | null;
  /** 新建计划跳转：挂载后聚焦输入框 */
  autoFocus?: boolean;
  /** autoFocus 时预填的引导语（提示用户直接在 AI 框里描述目标） */
  starterPrompt?: string;
  /**
   * 写作模式（沉浸式）：让 AI 修改/新建笔记正文时输出纯文本，
   * 不加 Markdown 语法符号。对话回复不受影响。
   */
  plainText?: boolean;
}

export function AiChatPanel({
  context,
  onStreamEnd,
  quote,
  onClearQuote,
  thread,
  aiExpanded = false,
  onToggleAiExpanded,
  studioRoot: studioRootProp,
  starterPrompt,
  plainText = false,
}: AiChatPanelProps) {
  const [input, setInput] = useState(starterPrompt ?? "");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const panelRef = useRef<ElementRef<"aside">>(null);
  const [studioRootFromDom, setStudioRootFromDom] = useState<HTMLElement | null>(null);
  const dialogContainer = studioRootProp ?? studioRootFromDom;
  /** 已通知过外层的提案工具调用，避免同一次工具结果触发多次拉取 */
  const notifiedProposalsRef = useRef<Set<string>>(new Set());

  // 自动向上查找 studio-root 容器（优先用传入的 studioRoot）
  useEffect(() => {
    if (studioRootProp) return;
    const root = panelRef.current?.closest<HTMLElement>(".studio-root") ?? null;
    setStudioRootFromDom(root);
  }, [studioRootProp]);

  const onStreamEndRef = useRef(onStreamEnd);
  useEffect(() => {
    onStreamEndRef.current = onStreamEnd;
  });

  const threadSurface = thread?.surface;
  const threadRefId = thread?.refId;
  const threadKey = threadSurface && threadRefId ? `${threadSurface}:${threadRefId}` : null;

  const [transport] = useState(
    () =>
      new DefaultChatTransport<ChatUIMessage>({
        api: "/api/ai",
        // 自定义 fetch 是唯一能拿到 X-Conversation-Id 的地方（transport 只交出 body）
        fetch: async (request, init) => {
          const response = await fetch(request, init);
          const id = response.headers.get("X-Conversation-Id");
          if (id) setConversationId(id);
          return response;
        },
        // 每请求的归属 / 模式在 sendMessage 的 options.body 里递进来；
        // transport 只创建一次，不能在这里读会变化的组件 state。
        prepareSendMessagesRequest: ({ messages, body }) => {
          const extra = (body ?? {}) as ChatRequestBody;
          const current = messages.at(-1);
          return {
            body: {
              protocol: "ui",
              conversationId: extra.conversationId,
              surface: extra.surface ?? "note",
              refId: extra.refId,
              plainText: extra.plainText,
              // 只发当前这一条；历史由服务端从 DB 加载
              messages:
                current?.role === "user"
                  ? [
                      {
                        id: current.id,
                        role: "user",
                        parts: [{ type: "text", text: partsText(current.parts) }],
                      },
                    ]
                  : [],
            },
          };
        },
      })
  );

  const {
    messages: liveMessages,
    sendMessage,
    setMessages: setLiveMessages,
    stop,
    status,
  } = useChat<ChatUIMessage>({
    transport,
    onError: (error) => {
      toast.error(readableAIError(error));
    },
    onFinish: ({ message, isAbort, isError }) => {
      // 中断 / 出错时不做「声称生成」的判定，但仍通知外层收尾
      let claimedProposalWithoutTool = false;
      if (!isAbort && !isError) {
        const parts = toViewParts(message.parts);
        const claimed = PROPOSAL_CLAIM_RE.test(partsText(message.parts));
        const succeeded = parts.some(
          (part) =>
            part.type === "tool" &&
            part.toolName === "proposeNoteEdit" &&
            part.state === "output-available"
        );
        claimedProposalWithoutTool = claimed && !succeeded;
      }
      // 交给宿主判定：宿主拉一次 pending 提案，确实一条都没有才提示重试
      onStreamEndRef.current?.({ claimedProposalWithoutTool });
    },
  });

  // 提案工具一成功就通知外层（宿主据此立刻拉 pending 提案渲染 diff），
  // 不必等整轮回答把「已生成修改建议」那段话讲完。
  useEffect(() => {
    for (const message of liveMessages) {
      if (message.role !== "assistant") continue;
      for (const part of toViewParts(message.parts)) {
        if (
          part.type === "tool" &&
          part.toolName === "proposeNoteEdit" &&
          part.state === "output-available" &&
          part.toolCallId &&
          !notifiedProposalsRef.current.has(part.toolCallId)
        ) {
          notifiedProposalsRef.current.add(part.toolCallId);
          onStreamEndRef.current?.();
        }
      }
    }
  }, [liveMessages]);

  // 挂载时从服务端取回「这篇文档/计划」的对话（取最近一条）。
  // 归属关系存在 conversation.surface + refId 上，浏览器不再保存任何会话状态。
  const [history, setHistory] = useState<ChatMessage[]>([]);
  const [loadedThreadKey, setLoadedThreadKey] = useState<string | null>(null);
  const historyLoading = threadKey !== null && loadedThreadKey !== threadKey;

  useEffect(() => {
    if (!threadKey || !threadSurface || !threadRefId) return;
    let cancelled = false;
    setHistory([]);
    setLiveMessages([]);

    const query = `surface=${threadSurface}&refId=${encodeURIComponent(threadRefId)}`;
    fetch(`/api/conversations?${query}`)
      .then((res) => (res.ok ? res.json() : { conversations: [] }))
      .then(async (data: { conversations?: { id: string }[] }) => {
        const latest = data.conversations?.[0];
        if (!latest) return;
        const res = await fetch(`/api/conversations/${latest.id}`);
        if (!res.ok) throw new Error("会话不存在");
        const detail = (await res.json()) as { messages?: MessageDTO[] };
        if (cancelled) return;
        setConversationId(latest.id);
        setHistory(
          (detail.messages ?? []).map((message) => ({
            id: message.id,
            role: message.role === "user" ? "user" : "assistant",
            content: message.content,
            parts: isViewParts(message.parts) ? message.parts : undefined,
            createdAt: new Date(message.createdAt),
          }))
        );
      })
      .catch(() => {
        // 取不到就当作新对话，不打断使用
      })
      .finally(() => {
        if (!cancelled) setLoadedThreadKey(threadKey);
      });

    return () => {
      cancelled = true;
    };
  }, [threadKey, threadSurface, threadRefId, setLiveMessages]);

  // 直播消息 + 历史消息合并渲染。历史用落库的 ViewPart，直播用 SDK 的 parts，
  // 在这里统一成 ChatMessage，MessageBubble 只认一种形状。
  const messages = useMemo<ChatMessage[]>(() => {
    const out: ChatMessage[] = history.map(normalizeEditReply);
    for (const message of liveMessages) {
      // 助手消息服务端不下发时间戳（每个 chunk 都带元数据会让流量翻倍），
      // 就近沿用上一条的时间，保证渲染是纯函数。
      const iso = message.metadata?.createdAt;
      out.push(
        normalizeEditReply({
          id: message.id,
          role: message.role === "user" ? "user" : "assistant",
          content: partsText(message.parts),
          parts: toViewParts(message.parts),
          createdAt: iso ? new Date(iso) : (out.at(-1)?.createdAt ?? new Date(0)),
        })
      );
    }
    return out;
  }, [history, liveMessages]);

  const loading = status === "submitted" || status === "streaming";

  // 进入文档工作室即聚焦输入框；「新建计划」引导语在 useState 初始化时预填
  useEffect(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => inputRef.current?.focus());
    });
  }, []);

  // 记录用户是否贴底：AI 生成时上滑查看历史不被拉回，只有贴近底部才自动跟随
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (nearBottomRef.current) bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  function send() {
    const content = input.trim();
    if (!content || loading) return;
    const finalContent = quote ? `关于笔记中选中的这段话：\n\n> ${quote}\n\n${content}` : content;
    setInput("");
    if (quote) onClearQuote?.();
    requestAnimationFrame(() => inputRef.current?.focus());

    void sendMessage(
      {
        text: finalContent,
        metadata: { createdAt: new Date().toISOString() },
      },
      {
        body: {
          conversationId: conversationId ?? undefined,
          surface: threadSurface ?? "note",
          refId: threadRefId,
          plainText,
        } satisfies ChatRequestBody,
      }
    );
  }

  function stopStreaming() {
    stop();
  }

  // 新对话：清空当前会话，下次发送时服务端会为这篇文档/计划新建一条
  // （旧对话仍挂在同一 refId 下，不再像以前那样成为够不着的孤儿）
  function newChat() {
    stop();
    setHistory([]);
    setLiveMessages([]);
    setInput("");
    setConversationId(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  // 请求新对话：有记录时先弹出局部确认框
  function requestNewChat() {
    if (messages.length === 0) {
      newChat();
      return;
    }
    setConfirmOpen(true);
  }

  function confirmClear() {
    newChat();
    setConfirmOpen(false);
  }

  return (
    <aside ref={panelRef} className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-white/[0.08]">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-white/[0.08] px-4">
        <Sparkle className="size-4 text-primary" weight="fill" />
        <span className="text-[13px] font-semibold">织宝</span>
        <span className="text-[10px] text-muted-foreground">
          {context ? "基于当前笔记" : "通用对话"}
        </span>
        <div className="ml-auto flex items-center gap-1">
          {onToggleAiExpanded && (
            <Tooltip>
              <TooltipTrigger render={
                <button
                  type="button"
                  onClick={onToggleAiExpanded}
                  className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground"
                />
              }>
                {aiExpanded ? (
                  <ArrowsInSimple className="size-3.5" />
                ) : (
                  <ArrowsOutSimple className="size-3.5" />
                )}
                {aiExpanded ? "收起" : "拉大"}
              </TooltipTrigger>
              <TooltipContent>{aiExpanded ? "收起对话面板" : "拉大对话面板"}</TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger render={
              <button
                type="button"
                onClick={requestNewChat}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground"
              />
            }>
              <Plus className="size-3.5" />
              新对话
            </TooltipTrigger>
            <TooltipContent>新对话（清空当前会话）</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto thin-scrollbar px-3 py-3">
        {messages.length === 0 && historyLoading ? (
          <div className="flex h-full items-center justify-center">
            <Zhibao scale={0.1} />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <Zhibao scale={0.13} />
            <p className="mt-4 text-[13px] font-medium text-foreground">
              {context ? "想让我帮你改这篇笔记吗？" : "有什么想记的？"}
            </p>
            <p className="mt-1.5 max-w-[260px] text-xs leading-relaxed text-muted-foreground">
              {context
                ? "可以直接说“把结构理清楚”或“把这段展开”，我会直接修改笔记，改完可以 Ctrl+Z 撤销。"
                : "我可以读你的笔记、陪你整理想法，也会记得你。"}
            </p>
            {context && (
              <div className="mt-4 flex w-full flex-col gap-1.5">
                {quickPromptsFor().map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => {
                      setInput(prompt);
                      inputRef.current?.focus();
                    }}
                    className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:border-primary/30 hover:text-foreground"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {messages.map((message, index) => (
              <MessageBubble
                key={message.id}
                message={message}
                toolStyle="inline"
                streaming={
                  loading && index === messages.length - 1 && message.role === "assistant"
                }
              />
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-white/[0.08] p-3">
        {quote && (
          <div className="mb-2 flex items-start gap-2 rounded-lg border border-primary/25 bg-primary/[0.06] px-3 py-2">
            <Quotes className="mt-0.5 size-3.5 shrink-0 text-primary" weight="fill" />
            <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-foreground/80 line-clamp-2">{quote}</p>
            <Tooltip>
              <TooltipTrigger render={
                <button
                  type="button"
                  onClick={onClearQuote}
                  className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                  aria-label="清除引用"
                />
              }>
                <X className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent>清除引用</TooltipContent>
            </Tooltip>
          </div>
        )}
        <div className="flex items-end gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 transition-colors focus-within:border-primary/40">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              e.target.style.height = "auto";
              e.target.style.height = `${e.target.scrollHeight}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            rows={1}
            placeholder="告诉织宝想怎么改这篇笔记…"
            className="no-scrollbar max-h-[90px] min-h-5 min-w-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent py-1 text-xs text-foreground outline-none placeholder:text-muted-foreground/60"
          />
          <Tooltip>
            <TooltipTrigger render={
              <button
                onClick={loading ? stopStreaming : send}
                disabled={!loading && !input.trim()}
                aria-label={loading ? "停止" : "发送"}
                className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition hover:bg-primary/90 disabled:opacity-40"
              />
            }>
              {loading ? (
                <Stop className="size-4" weight="fill" />
              ) : (
                <PaperPlaneTilt className="size-4" weight="fill" />
              )}
            </TooltipTrigger>
            <TooltipContent>{loading ? "停止" : "发送"}</TooltipContent>
          </Tooltip>
        </div>
        <p className="mt-1.5 text-center text-[10px] text-muted-foreground/50">
          框选文字后点「问织宝」可引用到对话
        </p>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent container={dialogContainer} className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>开始新对话？</DialogTitle>
            <DialogDescription>当前对话记录会被清空，且无法恢复。</DialogDescription>
          </DialogHeader>
          <DialogFooter className="bg-transparent">
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>取消</Button>
            <Button onClick={confirmClear}>清空</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
}
