"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowSquareOut,
  Check,
  Copy,
  Globe,
  Spinner,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  sharePath,
  type ShareMode,
  type ShareTheme,
} from "@/lib/notes/share";

interface ShareInfo {
  token: string;
  mode: ShareMode;
  /** 分享时的主题快照；老分享为 null */
  theme: ShareTheme | null;
  createdAt: string;
}

interface NoteShareDialogProps {
  noteId: string;
  /** 当前写作模式：分享页按此排版（写作 / Markdown 预览） */
  mode: ShareMode;
  /** 当前主题：分享时写入快照，之后笔记改主题不影响已分享页面 */
  theme?: ShareTheme;
  open: boolean;
  onClose: () => void;
}

// 笔记只读分享：创建 / 复制 / 打开预览 / 停止分享。
// 一个笔记同一时间只有一条有效链接，重复创建会复用已有 token。
export function NoteShareDialog({
  noteId,
  mode,
  theme,
  open,
  onClose,
}: NoteShareDialogProps) {
  const [share, setShare] = useState<ShareInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [copied, setCopied] = useState(false);

  const createShare = useCallback(
    async (silent = false) => {
      if (!silent) setBusy(true);
      try {
        const res = await fetch(`/api/notes/${noteId}/share`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(theme ? { mode, theme } : { mode }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (!silent) toast.error(body.error ?? "创建分享链接失败");
          return;
        }
        setShare(body.share as ShareInfo);
      } catch {
        if (!silent) toast.error("网络错误，创建分享链接失败");
      } finally {
        if (!silent) setBusy(false);
      }
    },
    [noteId, mode, theme]
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/notes/${noteId}/share`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error ?? "读取分享状态失败");
        return;
      }
      const info = (body.share ?? null) as ShareInfo | null;
      setShare(info);
      // 重新打开弹窗时若排版 / 主题已变，静默刷新这份快照
      const themeChanged =
        Boolean(theme) &&
        (info?.theme?.preset !== theme?.preset ||
          info?.theme?.opacity !== theme?.opacity ||
          (info?.theme?.background ?? null) !== (theme?.background ?? null));
      if (info && (info.mode !== mode || themeChanged)) void createShare(true);
    } catch {
      toast.error("网络错误，读取分享状态失败");
    } finally {
      setLoading(false);
    }
  }, [noteId, mode, theme, createShare]);

  useEffect(() => {
    if (!open) return;
    setConfirmRevoke(false);
    setCopied(false);
    setShare(null);
    void load();
  }, [open, load]);

  const revokeShare = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/notes/${noteId}/share`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(body.error ?? "停止分享失败");
        return;
      }
      setShare(null);
      setConfirmRevoke(false);
      toast.success("已停止分享，原链接立即失效");
    } catch {
      toast.error("网络错误，停止分享失败");
    } finally {
      setBusy(false);
    }
  }, [noteId]);

  const shareUrl = share
    ? `${typeof window === "undefined" ? "" : window.location.origin}${sharePath(share.token)}`
    : "";

  const copyLink = useCallback(async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      toast.success("链接已复制");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("复制失败，请手动选择链接复制");
    }
  }, [shareUrl]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="backdrop-blur-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Globe className="size-4 text-primary" weight="duotone" />
            只读分享
          </DialogTitle>
          <DialogDescription className="text-foreground/75">
            任何拿到链接的人都能阅读这篇笔记，但无法编辑，也看不到你的其他笔记。
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
            <Spinner className="size-4 animate-spin" />
            正在读取…
          </div>
        ) : share ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Input readOnly value={shareUrl} onFocus={(e) => e.currentTarget.select()} />
              <Button
                type="button"
                variant="outline"
                onClick={() => void copyLink()}
                className="shrink-0"
              >
                {copied ? (
                  <Check className="size-4" weight="bold" />
                ) : (
                  <Copy className="size-4" />
                )}
                {copied ? "已复制" : "复制"}
              </Button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <a
                href={sharePath(share.token)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline"
              >
                <ArrowSquareOut className="size-3.5" />
                在新标签页预览
              </a>

              {confirmRevoke ? (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    停止后链接立即失效
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmRevoke(false)}
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={busy}
                    onClick={() => void revokeShare()}
                  >
                    确认停止
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmRevoke(true)}
                >
                  停止分享
                </Button>
              )}
            </div>
          </div>
        ) : (
          <Button
            type="button"
            onClick={() => void createShare()}
            disabled={busy}
            className="w-full"
          >
            {busy ? <Spinner className="size-4 animate-spin" /> : <Globe className="size-4" />}
            创建分享链接
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
