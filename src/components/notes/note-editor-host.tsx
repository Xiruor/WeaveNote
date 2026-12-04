"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { ClockCounterClockwise, ShareNetwork } from "@phosphor-icons/react";
import { toast } from "sonner";
import { MarkdownStudio } from "@/components/studio/markdown-studio";
import type { WritingMode } from "@/components/studio/editor-pane";
import type { StudioThemeValue } from "@/lib/studio/prefs-cookie";
import { NoteHistoryPanel } from "@/components/notes/note-history-panel";
import { NoteShareDialog } from "@/components/notes/note-share-dialog";
import {
  diffLines,
  mergeWithDecisions,
  splitHunks,
  type DiffHunk,
  type DiffLine,
  type HunkDecision,
} from "@/lib/diff";

interface NoteEditorHostProps {
  note: { id: string; title: string; content: string };
  /** 从笔记库「沉浸创作」入口进来时直接落到沉浸式写作模式 */
  initialWritingMode?: WritingMode;
  initialFocusMode?: boolean;
  /** 服务端 cookie 解析出的上次主题（首帧直出，避免顶栏先闪默认配色） */
  initialTheme?: StudioThemeValue;
  /** 这篇笔记上次的设置 / 目录面板开合；undefined = 没有记录，默认展开 */
  initialOutlineOpen?: boolean;
  /** 这篇笔记上次的 AI 面板开合；undefined = 没有记录，默认展开 */
  initialAiOpen?: boolean;
  /** 初始模式只用于本次首帧，不写进全局「上次选择」（默认笔记固定为 Markdown 专注） */
  persistInitialMode?: boolean;
}

/**
 * 右下角提示挂在 body 上，读不到 `.studio-root` 作用域里的主题色变量，
 * 所以弹出前从工作室根节点取一次当前主色，写成内联样式带过去。
 */
function studioToastStyle(): CSSProperties | undefined {
  const root = typeof document === "undefined" ? null : document.querySelector<HTMLElement>(".studio-root");
  if (!root) return undefined;
  const styles = getComputedStyle(root);
  const background = styles.getPropertyValue("--primary").trim();
  const color = styles.getPropertyValue("--primary-foreground").trim();
  if (!background || !color) return undefined;
  return { background, color, borderColor: background };
}

/** GET /api/notes/[id]/proposals 返回的提案行 */
interface PendingProposal {
  id: string;
  noteId: string;
  newTitle: string | null;
  newContent: string;
  reason: string | null;
  status: string;
  createdAt: string;
}

/** 内联对照中正在审阅的提案 */
interface Review {
  proposal: PendingProposal;
  lines: DiffLine[];
  hunks: DiffHunk[];
  /** hunk.index → 决定；缺省 = 待定 */
  decisions: Record<number, HunkDecision>;
}

// 笔记编辑器宿主：把 MarkdownStudio 接到 /api/notes/[id]。
// · 自动保存（1200ms debounce）/ Ctrl+S / 保存状态由 MarkdownStudio 内建，
//   这里只提供 onSave（PATCH content）与 onRename（PATCH title）
// · AI 面板：context.kind = "note"，会话归属记在 conversation.surface=note + refId
// · M3：AI 流结束后拉 pending 提案 → 编辑器右栏内联 diff，逐段 放弃/应用；
//   应用走 proposals/apply（事务里校验 baseHash、写版本快照、重建索引）
// · 沉浸模式：页面在 (editor) 路由组，无站点导航；ESC 直接回笔记库
export function NoteEditorHost({
  note,
  initialWritingMode,
  initialFocusMode,
  initialTheme,
  initialOutlineOpen,
  initialAiOpen,
  persistInitialMode,
}: NoteEditorHostProps) {
  const router = useRouter();

  // live 跟踪编辑器当前已保存的正文/标题，作为 diff 的「改动前」基准。
  // 不用初始 note.content：用户在本会话里编辑并自动保存后，基准必须跟着变，
  // 否则内联 diff 会把用户自己的改动误标成「被 AI 删除」。
  const [live, setLive] = useState({ title: note.title, content: note.content });
  // live 的同步镜像：异步回调（拉提案）里读基准内容，不依赖闭包快照
  const liveRef = useRef(live);
  const updateLive = useCallback((next: { title: string; content: string }) => {
    liveRef.current = next;
    setLive(next);
  }, []);
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  // 跟随编辑器当前写作模式：分享时记录排版样式
  const [writingMode, setWritingMode] = useState<WritingMode>(
    initialWritingMode ?? "markdown"
  );
  // 跟随编辑器当前主题：分享时记录主题快照（之后笔记改主题不影响已分享页面）
  const [shareTheme, setShareTheme] = useState<StudioThemeValue | undefined>(
    initialTheme
  );
  // 提交后回写编辑器内容（服务端已落库，不再触发自动保存）
  const [contentOverride, setContentOverride] = useState<{
    content: string;
    nonce: number;
  }>();

  const patchNote = useCallback(
    async (body: Record<string, unknown>) => {
      const res = await fetch(`/api/notes/${note.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? "保存失败");
      }
    },
    [note.id]
  );

  const handleSave = useCallback(
    async (content: string) => {
      await patchNote({ content });
      updateLive({ ...liveRef.current, content });
    },
    [patchNote, updateLive]
  );

  const handleRename = useCallback(
    async (title: string) => {
      await patchNote({ title });
      updateLive({ ...liveRef.current, title });
    },
    [patchNote, updateLive]
  );

  // 历史版本恢复成功：服务端已落库，直接回写编辑器并同步基准
  const handleRestored = useCallback(
    (saved: { id: string; title: string; content: string }) => {
      updateLive({ title: saved.title, content: saved.content });
      setContentOverride({ content: saved.content, nonce: Date.now() });
      toast.success("已恢复到该历史版本");
    },
    [updateLive]
  );

  // AI 流结束后拉取最新一条 pending 提案，进入内联对照。
  // retry：模型说完「已生成」到 DB 落库之间可能有极短的时序差（工具在服务端
  // 流式执行，客户端拿到工具结果时通常已提交），重试几次把这种抖动兜掉。
  const fetchProposal = useCallback(
    async (options?: { retry?: boolean }) => {
      const attempts = options?.retry ? 3 : 1;
      for (let attempt = 0; attempt < attempts; attempt++) {
        try {
          const res = await fetch(`/api/notes/${note.id}/proposals?status=pending`);
          if (!res.ok) return null;
          const data = await res.json();
          const list: PendingProposal[] = Array.isArray(data.proposals)
            ? data.proposals
            : [];
          const proposal = list[0];
          if (!proposal) {
            if (attempt < attempts - 1) {
              await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
              continue;
            }
            return null;
          }
          // 基准取「已保存正文」：编辑区此刻显示的就是它
          const lines = diffLines(liveRef.current.content, proposal.newContent);
          // 同一条提案重复拉取时保留用户已做的逐段取舍
          setReview((prev) =>
            prev?.proposal.id === proposal.id
              ? prev
              : { proposal, lines, hunks: splitHunks(lines), decisions: {} }
          );
          return proposal;
        } catch {
          // 拉取失败不阻塞编辑器
          return null;
        }
      }
      return null;
    },
    [note.id]
  );

  const handleAiStreamEnd = useCallback(
    async (info?: { claimedProposalWithoutTool?: boolean }) => {
      const proposal = await fetchProposal({ retry: true });
      // AI 嘴上说生成了、但整轮没调工具 / 工具也失败：宿主这边确实没有
      // pending 提案可渲染。别让用户对着空正文区找 diff，直接提示重试。
      if (!proposal && info?.claimedProposalWithoutTool) {
        toast.error("AI修改失败", {
          description: "AI 只描述了改动，没有真正生成提案，再对它说一次即可。",
          style: studioToastStyle(),
          classNames: { description: "text-current! opacity-80" },
        });
      }
    },
    [fetchProposal]
  );

  // AI 回复里的「导入笔记」：把图追加到已保存正文，落一条提案后立即打开内联 diff。
  // 不直接改正文——与 Agent 的 proposeNoteEdit 走同一条确认链路。
  const handleImportDiagram = useCallback(
    async (code: string) => {
      const block = `\`\`\`mermaid\n${code}\n\`\`\``;
      const base = liveRef.current.content.trimEnd();
      const newContent = base ? `${base}\n\n${block}\n` : `${block}\n`;

      const res = await fetch(`/api/notes/${note.id}/proposals`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newContent, reason: "导入 AI 生成的图示" }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? "导入失败，请重试");
      }
      await fetchProposal();
    },
    [note.id, fetchProposal]
  );

  // 进入笔记时就检查有没有遗留的待确认提案（例如上一轮对话生成的）
  useEffect(() => {
    void fetchProposal();
  }, [fetchProposal]);

  // 逐段取舍后的草稿：左侧正文实时反映「已应用」的那些改动
  const draftContent = useMemo(() => {
    if (!review) return null;
    const merged = mergeWithDecisions(review.lines, review.decisions);
    return live.content.endsWith("\n") && merged.length > 0
      ? `${merged}\n`
      : merged;
  }, [review, live.content]);

  const allDecided = useMemo(() => {
    if (!review || review.hunks.length === 0) return false;
    return review.hunks.every((hunk) => review.decisions[hunk.index] !== undefined);
  }, [review]);

  const titleChange = useMemo(() => {
    const next = review?.proposal.newTitle?.trim();
    if (!next || next === live.title) return null;
    return { from: live.title, to: next };
  }, [review, live.title]);

  const decide = useCallback((index: number, decision: HunkDecision) => {
    setReview((prev) =>
      prev
        ? { ...prev, decisions: { ...prev.decisions, [index]: decision } }
        : prev
    );
  }, []);

  /** 提交到 apply 接口：content 是逐段取舍后的最终正文 */
  const commit = useCallback(
    async (content: string, title?: string | null) => {
      if (!review) return;
      setBusy(true);
      try {
        const res = await fetch(`/api/notes/proposals/${review.proposal.id}/apply`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(title ? { content, title } : { content }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error(body.error ?? "应用失败，请重试");
          if (res.status === 409) setReview(null);
          return;
        }
        const saved = body.note as { id: string; title: string; content: string };
        updateLive({ title: saved.title, content: saved.content });
        setContentOverride({ content: saved.content, nonce: Date.now() });
        setReview(null);
        toast.success("已应用修改");
      } catch {
        toast.error("网络错误，应用失败");
      } finally {
        setBusy(false);
      }
    },
    [review, updateLive]
  );

  const reject = useCallback(async () => {
    if (!review) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/notes/proposals/${review.proposal.id}/reject`,
        { method: "POST" }
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(body.error ?? "放弃失败，请重试");
        return;
      }
      setReview(null);
    } catch {
      toast.error("网络错误，放弃失败");
    } finally {
      setBusy(false);
    }
  }, [review]);

  /** 顶部浮条主按钮：全部待定时 = 应用全部；都已处置 = 完成应用（只提交选中的） */
  const handleApplyAll = useCallback(() => {
    if (!review) return;
    if (!allDecided) {
      void commit(review.proposal.newContent, review.proposal.newTitle);
      return;
    }
    const accepted = review.hunks.some(
      (hunk) => review.decisions[hunk.index] === "accepted"
    );
    if (!accepted) {
      void reject();
      return;
    }
    void commit(draftContent ?? live.content, titleChange?.to);
  }, [review, allDecided, draftContent, live.content, titleChange, commit, reject]);

  // ESC 退出沉浸模式。输入框里 ESC 优先留给「取消重命名」等本地交互；
  // 对照模式下 ESC 先放弃本次提案，避免误退页面。
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      // 沉浸模式自己处理 ESC（退出到对照），已经 preventDefault 的不再退页面
      if (event.defaultPrevented) return;
      // 历史抽屉 / 分享弹窗自己处理 ESC，不退回笔记库
      if (historyOpen || shareOpen) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      if (review && !busy) {
        void reject();
        return;
      }
      router.push("/notes");
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router, review, busy, reject, historyOpen]);

  const diffReview = useMemo(
    () =>
      review && draftContent !== null
        ? {
            draftContent,
            lines: review.lines,
            hunks: review.hunks,
            decisions: review.decisions,
            titleChange,
            allDecided,
            busy,
            onDecide: decide,
            onApplyAll: handleApplyAll,
            onRejectAll: () => void reject(),
          }
        : undefined,
    [
      review,
      draftContent,
      titleChange,
      allDecided,
      busy,
      decide,
      handleApplyAll,
      reject,
    ]
  );

  return (
    <div className="h-full">
      <MarkdownStudio
        document={{ id: note.id, title: live.title, content: note.content }}
        onSave={handleSave}
        onRename={handleRename}
        backHref="/notes"
        backLabel="笔记库"
        defaultWritingMode={initialWritingMode}
        defaultFocusMode={initialFocusMode}
        initialTheme={initialTheme}
        defaultOutlineOpen={initialOutlineOpen}
        defaultAiOpen={initialAiOpen}
        persistInitialMode={persistInitialMode}
        onWritingModeChange={setWritingMode}
        onThemeChange={setShareTheme}
        contentOverride={contentOverride}
        diffReview={diffReview}
        headerActions={
          <>
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="hidden shrink-0 items-center gap-1.5 rounded-lg border border-foreground/10 bg-foreground/[0.04] px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground sm:flex"
            >
              <ClockCounterClockwise className="size-3.5" />
              历史
            </button>
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              className="hidden shrink-0 items-center gap-1.5 rounded-lg border border-foreground/10 bg-foreground/[0.04] px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground sm:flex"
            >
              <ShareNetwork className="size-3.5" />
              分享
            </button>
          </>
        }
        // 挂进 studio-root 内部，抽屉继承当前文档主题的配色变量
        overlay={
          <>
            <NoteHistoryPanel
              noteId={note.id}
              open={historyOpen}
              onClose={() => setHistoryOpen(false)}
              onRestored={handleRestored}
            />
            <NoteShareDialog
              noteId={note.id}
              mode={writingMode}
              theme={shareTheme}
              open={shareOpen}
              onClose={() => setShareOpen(false)}
            />
          </>
        }
        ai={{
          context: { kind: "note", refId: note.id },
          onStreamEnd: handleAiStreamEnd,
          onImportDiagram: handleImportDiagram,
        }}
      />
    </div>
  );
}
