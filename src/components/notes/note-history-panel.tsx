"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowCounterClockwise,
  ClockCounterClockwise,
  Spinner,
  X,
} from "@phosphor-icons/react";
import { toast } from "sonner";

/** GET /api/notes/[id]/versions 返回的元数据 */
interface VersionMeta {
  id: string;
  title: string;
  createdAt: string;
  length: number;
}

interface VersionDetail extends VersionMeta {
  content: string;
}

interface NoteHistoryPanelProps {
  noteId: string;
  open: boolean;
  onClose: () => void;
  /** 恢复成功：宿主负责同步编辑器内容并提示 */
  onRestored: (note: { id: string; title: string; content: string }) => void;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// 笔记历史版本抽屉：列表 → 点开预览 → 二次确认恢复。
// 版本由 PATCH 保存时按节流规则自动写入，这里只做展示与回滚。
export function NoteHistoryPanel({
  noteId,
  open,
  onClose,
  onRestored,
}: NoteHistoryPanelProps) {
  const [versions, setVersions] = useState<VersionMeta[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<VersionDetail | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const loadVersions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/notes/${noteId}/versions?limit=30`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error ?? "读取历史版本失败");
        return;
      }
      setVersions(Array.isArray(body.versions) ? body.versions : []);
    } catch {
      toast.error("网络错误，读取历史版本失败");
    } finally {
      setLoading(false);
    }
  }, [noteId]);

  // 每次打开都重新拉取，避免展示过期列表
  useEffect(() => {
    if (!open) return;
    setSelectedId(null);
    setPreview(null);
    setConfirmId(null);
    void loadVersions();
  }, [open, loadVersions]);

  // ESC 关闭抽屉（优先于宿主的返回笔记库）
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const selectVersion = useCallback(
    async (versionId: string) => {
      if (selectedId === versionId) {
        setSelectedId(null);
        setPreview(null);
        return;
      }
      setSelectedId(versionId);
      setPreview(null);
      setConfirmId(null);
      setPreviewLoading(true);
      try {
        const res = await fetch(
          `/api/notes/${noteId}/versions/${versionId}`
        );
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error(body.error ?? "读取版本内容失败");
          return;
        }
        setPreview(body.version as VersionDetail);
      } catch {
        toast.error("网络错误，读取版本内容失败");
      } finally {
        setPreviewLoading(false);
      }
    },
    [noteId, selectedId]
  );

  const restore = useCallback(
    async (versionId: string) => {
      setRestoringId(versionId);
      try {
        const res = await fetch(
          `/api/notes/${noteId}/versions/${versionId}/restore`,
          { method: "POST" }
        );
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error(body.error ?? "恢复失败，请重试");
          return;
        }
        const saved = body.note as {
          id: string;
          title: string;
          content: string;
        };
        onRestored(saved);
        setSelectedId(null);
        setPreview(null);
        setConfirmId(null);
        onClose();
      } catch {
        toast.error("网络错误，恢复失败");
      } finally {
        setRestoringId(null);
      }
    },
    [noteId, onRestored, onClose]
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex justify-end">
      <div
        className="absolute inset-0 bg-black/30 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden
      />
      <aside
        className="relative flex h-full w-full max-w-[380px] flex-col border-l border-[color:var(--studio-border,rgba(255,255,255,0.08))] text-[color:var(--studio-text,#e6e6e6)] shadow-2xl"
        style={{ backgroundColor: "var(--studio-base, #0b1220)" }}
      >
        <header
          className="flex h-14 shrink-0 items-center gap-2 border-b border-[color:var(--studio-border,rgba(255,255,255,0.08))] px-4"
          style={{ backgroundColor: "var(--studio-base, #0b1220)" }}
        >
          <ClockCounterClockwise className="size-4 text-[color:var(--studio-text-muted,#9aa4b2)]" />
          <h2 className="flex-1 text-sm font-semibold">历史版本</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭历史版本"
            className="rounded-full p-1.5 text-[color:var(--studio-text-muted,#9aa4b2)] transition-colors hover:bg-[color:var(--studio-th-bg,rgba(255,255,255,0.05))] hover:text-[color:var(--studio-heading,#ffffff)]"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-3">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-[color:var(--studio-text-muted,#9aa4b2)]">
              <Spinner className="size-4 animate-spin" />
              正在读取…
            </div>
          ) : versions.length === 0 ? (
            <div className="px-2 py-16 text-center text-xs leading-relaxed text-[color:var(--studio-text-muted,#9aa4b2)]">
              还没有历史版本。
              <br />
              正文改动并保存后会自动生成，5 分钟内的多次保存合并为一条。
            </div>
          ) : (
            <ul className="space-y-2">
              {versions.map((version) => {
                const active = selectedId === version.id;
                return (
                  <li
                    key={version.id}
                    className={`rounded-lg border transition-colors ${
                      active
                        ? "border-primary/40 bg-primary/[0.04]"
                        : "border-[color:var(--studio-border,rgba(255,255,255,0.08))] hover:bg-[color:var(--studio-th-bg,rgba(255,255,255,0.05))]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void selectVersion(version.id)}
                      className="w-full px-3 py-2.5 text-left"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium">
                          {version.title || "无标题"}
                        </span>
                        <span className="shrink-0 text-[11px] text-[color:var(--studio-text-muted,#9aa4b2)]">
                          {formatTime(version.createdAt)}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[color:var(--studio-text-muted,#9aa4b2)]">
                        {version.length} 字符
                      </div>
                    </button>

                    {active && (
                      <div className="border-t border-[color:var(--studio-border,rgba(255,255,255,0.08))] px-3 pb-3 pt-2">
                        {previewLoading ? (
                          <div className="flex items-center justify-center gap-2 py-6 text-xs text-[color:var(--studio-text-muted,#9aa4b2)]">
                            <Spinner className="size-3.5 animate-spin" />
                            加载中…
                          </div>
                        ) : (
                          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-[color:var(--studio-th-bg,rgba(255,255,255,0.05))] p-2 text-[11px] leading-relaxed text-[color:var(--studio-text-muted,#9aa4b2)]">
                            {preview?.content || "（空笔记）"}
                          </pre>
                        )}

                        <div className="mt-2 flex items-center justify-end gap-2">
                          {confirmId === version.id ? (
                            <>
                              <span className="mr-auto text-[11px] text-[color:var(--studio-text-muted,#9aa4b2)]">
                                当前内容会先存为新版本
                              </span>
                              <button
                                type="button"
                                onClick={() => setConfirmId(null)}
                                className="rounded-full border border-[color:var(--studio-border,rgba(255,255,255,0.08))] px-3 py-1 text-[11px] font-medium text-[color:var(--studio-text-muted,#9aa4b2)] transition-colors hover:bg-[color:var(--studio-th-bg,rgba(255,255,255,0.05))]"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                disabled={restoringId === version.id}
                                onClick={() => void restore(version.id)}
                                className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
                              >
                                {restoringId === version.id ? (
                                  <Spinner className="size-3 animate-spin" />
                                ) : (
                                  <ArrowCounterClockwise
                                    className="size-3"
                                    weight="bold"
                                  />
                                )}
                                确认恢复
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmId(version.id)}
                              className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary/20"
                            >
                              <ArrowCounterClockwise
                                className="size-3"
                                weight="bold"
                              />
                              恢复到此版本
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
