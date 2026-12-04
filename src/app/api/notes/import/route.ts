import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth-utils";
import { prisma } from "@/lib/prisma";
import { revalidateTag } from "next/cache";
import { makeSnippet } from "@/lib/notes/snippet";
import { NOTES_LIST_TAG } from "@/lib/notes/list-cache";
import {
  IMPORT_MAX_BYTES,
  importFormatOf,
  normalizeImportedText,
  pickWritingMode,
  type ImportFormat,
} from "@/lib/notes/import-format";

// 文档解析依赖 mammoth（docx）与 pdf.js（unpdf），只能在 Node 运行时跑
export const runtime = "nodejs";

const NOTE_TITLE_MAX = 120;

interface MammothLike {
  convertToMarkdown(input: { buffer: Buffer }): Promise<{ value: string }>;
}

// POST /api/notes/import — 上传文档并直接落库为一篇笔记（multipart/form-data）
// 字段：file（必填）、title（可选，留空 = 未命名笔记）、folderId（可选）
export async function POST(request: NextRequest) {
  try {
    const user = await getAuthUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "请选择要上传的文件" }, { status: 400 });
    }
    if (file.size === 0) {
      return NextResponse.json({ error: "文件是空的" }, { status: 400 });
    }
    if (file.size > IMPORT_MAX_BYTES) {
      return NextResponse.json({ error: "文件超过 10 MB 限制" }, { status: 413 });
    }
    const format = importFormatOf(file.name);
    if (!format) {
      return NextResponse.json(
        { error: "暂不支持该格式，仅支持 .txt / .md / .docx / .pdf" },
        { status: 415 }
      );
    }

    let extracted: ExtractResult;
    try {
      extracted = await extractContent(
        Buffer.from(await file.arrayBuffer()),
        format
      );
    } catch (error) {
      console.error("Import parse error:", error);
      return NextResponse.json(
        { error: "文档解析失败，请确认文件未损坏" },
        { status: 422 }
      );
    }
    const content = normalizeImportedText(extracted.content, format);
    if (!content.trim()) {
      return NextResponse.json(
        {
          error:
            format === "pdf"
              ? "没有提取到文字，可能是扫描件（暂不支持图片识别）"
              : "文档里没有可导入的文字",
        },
        { status: 422 }
      );
    }

    const rawTitle = form?.get("title");
    const title =
      typeof rawTitle === "string" && rawTitle.trim()
        ? rawTitle.trim().slice(0, NOTE_TITLE_MAX)
        : "未命名笔记";

    const rawFolderId = form?.get("folderId");
    let folderId: string | null = null;
    if (typeof rawFolderId === "string" && rawFolderId) {
      const folder = await prisma.folder.findFirst({
        where: { id: rawFolderId, userId: user.id },
        select: { id: true },
      });
      if (!folder) {
        return NextResponse.json({ error: "文件夹不存在" }, { status: 400 });
      }
      folderId = folder.id;
    }

    const note = await prisma.note.create({
      data: { userId: user.id, title, content, snippet: makeSnippet(content), folderId },
      select: { id: true, title: true },
    });

    revalidateTag(NOTES_LIST_TAG, "max");

    return NextResponse.json({
      note,
      writingMode: pickWritingMode(content, format),
      ...(extracted.imagesSkipped
        ? {
            warning: `文档中的 ${extracted.imagesSkipped} 张图片未导入（当前只导入文字）`,
          }
        : {}),
    });
  } catch (error) {
    console.error("Import note error:", error);
    return NextResponse.json({ error: "导入失败，请重试" }, { status: 500 });
  }
}

interface ExtractResult {
  content: string;
  /** docx 里被跳过的内嵌图片数量（图片暂不上传，只导入文字） */
  imagesSkipped?: number;
}

/** mammoth 会把 docx 内嵌图片转成 data URI，直接落库就是一大段 base64 乱码 */
const DOCX_IMAGE_DATA_URI = /!\[[^\]]*\]\(\s*data:[^)\s]+\)/g;

/** 按格式提取纯文本 / Markdown；解析器按需加载，避免拖慢其他路由 */
async function extractContent(
  buffer: Buffer,
  format: ImportFormat
): Promise<ExtractResult> {
  if (format === "txt" || format === "md") {
    return { content: decodeText(buffer) };
  }

  if (format === "docx") {
    const imported = (await import("mammoth")) as unknown as
      | MammothLike
      | { default: MammothLike };
    // mammoth 用 `export =` 导出，ESM interop 后可能挂在 default 上
    const mammoth =
      "convertToMarkdown" in imported ? imported : imported.default;
    const { value } = await mammoth.convertToMarkdown({ buffer });
    const imagesSkipped = value.match(DOCX_IMAGE_DATA_URI)?.length ?? 0;
    const content = value
      .replace(DOCX_IMAGE_DATA_URI, "")
      .replace(/<img\b[^>]*>/gi, "")
      .replace(/data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+/gi, "");
    return { content, imagesSkipped };
  }

  const { extractText } = await import("unpdf");
  const { text } = await extractText(new Uint8Array(buffer), {
    mergePages: true,
  });
  return { content: text };
}

/**
 * txt / md 解码：先按严格 UTF-8，失败再试 GBK（Windows 中文 txt 常见），
 * 最后退回宽松 UTF-8。
 */
function decodeText(buffer: Buffer): string {
  const bytes = new Uint8Array(
    buffer.buffer,
    buffer.byteOffset,
    buffer.byteLength
  );
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("gbk").decode(bytes);
    } catch {
      return buffer.toString("utf8");
    }
  }
}
