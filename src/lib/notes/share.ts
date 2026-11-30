import { randomBytes } from "node:crypto";

// 分享 token：128 位随机数的 base64url（22 字符），不可枚举。
// 校验规则同时用于公开页：非法格式直接 404，不查库。
const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export function generateShareToken(): string {
  return randomBytes(16).toString("base64url");
}

export function isValidShareToken(token: string): boolean {
  return SHARE_TOKEN_PATTERN.test(token);
}

export function sharePath(token: string): string {
  return `/s/${token}`;
}

export type ShareMode = "markdown" | "immersive";

/** 分享排版模式：只接受两个已知值，其余一律按 Markdown 预览排版 */
export function normalizeShareMode(value: unknown): ShareMode {
  return value === "immersive" ? "immersive" : "markdown";
}
