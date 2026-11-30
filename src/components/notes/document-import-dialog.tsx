"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  FileText,
  Plus,
  Spinner,
  TextT,
  UploadSimple,
  X,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  IMPORT_ACCEPT,
  IMPORT_MAX_BYTES,
  importFormatOf,
  normalizeImportedText,
  pickWritingMode,
  type ImportFormat,
} from "@/lib/notes/import-format";

const TITLE_PLACEHOLDER = "笔记标题（留空则用「未命名笔记」）";

interface PickedFile {
  file: File;
  format: ImportFormat;
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * 上传文档 / 粘贴文本 → 新建一篇笔记。
 * 保存成功后按内容类型直接进入对应写作模式，并展开目录 / 设置与 AI 面板：
 *   · Markdown（含 .md / .docx）→ ?writing=markdown
 *   · 纯文本（含 .txt / .pdf）  → ?writing=immersive（写作模式）
 */
export function DocumentImportDialog({
  open,
  onOpenChange,
  folderId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 保存到当前选中的文件夹；null = 未归档 */
  folderId: string | null;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteTitle, setPasteTitle] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [picked, setPicked] = useState<PickedFile | null>(null);
  const [fileTitle, setFileTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  // 关闭时清空，避免下次打开残留上一篇的内容
  const resetForm = useCallback(() => {
    setPasteOpen(false);
    setPasteTitle("");
    setPasteText("");
    setPicked(null);
    setFileTitle("");
    setBusy(false);
    setDragOver(false);
  }, []);

  const closeDialog = useCallback(() => {
    resetForm();
    onOpenChange(false);
  }, [onOpenChange, resetForm]);

  const openNote = useCallback(
    (noteId: string, mode: "markdown" | "immersive") => {
      closeDialog();
      router.push(`/notes/${noteId}?writing=${mode}&focus=0&panels=1`);
    },
    [closeDialog, router]
  );

  function acceptFile(next: File | null | undefined) {
    if (!next) return;
    const format = importFormatOf(next.name);
    if (!format) {
      toast.error("暂不支持该格式", {
        description: "支持 .txt / .md / .docx / .pdf",
      });
      return;
    }
    if (next.size > IMPORT_MAX_BYTES) {
      toast.error("文件超过 10 MB 限制");
      return;
    }
    if (next.size === 0) {
      toast.error("文件是空的");
      return;
    }
    setPicked({ file: next, format });
    // 默认用文件名当标题，用户可改；清空则落库为「未命名笔记」
    setFileTitle(next.name.replace(/\.[^.]+$/, "").slice(0, 120));
    setPasteOpen(false);
  }

  async function saveFile() {
    if (!picked || busy) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", picked.file);
      form.append("title", fileTitle.trim());
      if (folderId) form.append("folderId", folderId);
      const res = await fetch("/api/notes/import", {
        method: "POST",
        body: form,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error ?? "导入失败，请重试");
        return;
      }
      const noteId = data?.note?.id as string | undefined;
      if (!noteId) {
        toast.error("导入失败，请重试");
        return;
      }
      toast.success(
        "已保存为笔记",
        data?.warning ? { description: data.warning } : undefined
      );
      openNote(noteId, data?.writingMode === "markdown" ? "markdown" : "immersive");
    } catch {
      toast.error("网络错误，请重试");
    } finally {
      setBusy(false);
    }
  }

  async function savePaste() {
    if (busy) return;
    const content = normalizeImportedText(pasteText, "txt");
    if (!content) {
      toast.error("先粘贴一些内容");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: pasteTitle.trim() || undefined,
          content,
          folderId,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error ?? "保存失败，请重试");
        return;
      }
      const noteId = data?.note?.id as string | undefined;
      if (!noteId) {
        toast.error("保存失败，请重试");
        return;
      }
      toast.success("已保存为笔记");
      openNote(noteId, pickWritingMode(content));
    } catch {
      toast.error("网络错误，请重试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) resetForm();
        onOpenChange(next);
      }}
    >
      {/* 单一容器：三个区块贴合堆叠，区块间用分割线；关闭某个区块后其余自动合拢 */}
      <DialogContent className="max-h-[85vh] gap-0 overflow-y-auto p-0 sm:max-w-[440px]">
        <DialogHeader className="sr-only">
          <DialogTitle>上传文档</DialogTitle>
        </DialogHeader>

        <div className="divide-y divide-white/10">
          {/* 拖拽上传区 */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              acceptFile(e.dataTransfer.files?.[0]);
            }}
            className={`px-4 py-6 text-center transition-colors ${
              dragOver ? "bg-primary/10" : ""
            }`}
          >
            <UploadSimple className="mx-auto size-6 text-muted-foreground" />
            <p className="mt-3 text-sm text-foreground/80">
              拖拽文件到此处，或点击下方按钮
            </p>
            <div className="mt-4 flex items-center justify-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
              >
                <FileText className="size-4" />
                上传文件
              </Button>
              <Button
                variant={pasteOpen ? "default" : "outline"}
                size="sm"
                disabled={busy}
                onClick={() => setPasteOpen((prev) => !prev)}
              >
                <TextT className="size-4" />
                粘贴文本
              </Button>
            </div>
            <p className="mt-3 text-[11px] text-muted-foreground">
              支持 .txt .md .pdf .docx，单文件 ≤ 10 MB
            </p>
            <input
              ref={inputRef}
              type="file"
              accept={IMPORT_ACCEPT}
              className="hidden"
              onChange={(e) => {
                acceptFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>

          {/* 已选文件：确认标题后保存 */}
          {picked && (
            <div className="px-4 py-3">
              <div className="flex items-center gap-2 text-sm">
                <FileText className="size-4 shrink-0 text-primary/80" />
                <span className="min-w-0 flex-1 truncate">{picked.file.name}</span>
                <button
                  type="button"
                  title="移除"
                  disabled={busy}
                  onClick={() => setPicked(null)}
                  className="rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground/70">
                {humanSize(picked.file.size)}
              </p>
              <Input
                value={fileTitle}
                onChange={(e) => setFileTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void saveFile();
                }}
                placeholder={TITLE_PLACEHOLDER}
                className="mt-2"
              />
              <Button
                className="mt-2 w-full"
                disabled={busy}
                onClick={() => void saveFile()}
              >
                {busy ? (
                  <Spinner className="size-4 animate-spin" />
                ) : (
                  <Plus className="size-4" weight="bold" />
                )}
                保存为笔记
              </Button>
            </div>
          )}

          {/* 粘贴文本 */}
          {pasteOpen && (
            <div className="px-4 py-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-medium">粘贴文本</span>
                <button
                  type="button"
                  title="收起"
                  disabled={busy}
                  onClick={() => setPasteOpen(false)}
                  className="rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              <Input
                autoFocus
                value={pasteTitle}
                onChange={(e) => setPasteTitle(e.target.value)}
                placeholder={TITLE_PLACEHOLDER}
              />
              <Textarea
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder="在此粘贴 Markdown 或纯文本…"
                className="mt-2 min-h-40 resize-none"
              />
              <Button
                className="mt-2 w-full"
                disabled={busy}
                onClick={() => void savePaste()}
              >
                {busy ? (
                  <Spinner className="size-4 animate-spin" />
                ) : (
                  <Plus className="size-4" weight="bold" />
                )}
                保存为笔记
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
