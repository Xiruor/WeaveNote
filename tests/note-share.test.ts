import { describe, expect, it } from "vitest";
import {
  generateShareToken,
  isValidShareToken,
  normalizeShareMode,
  sharePath,
} from "@/lib/notes/share";

describe("share token", () => {
  it("生成的 token 至少 16 字符", () => {
    const token = generateShareToken();
    expect(token.length).toBeGreaterThanOrEqual(16);
  });

  it("生成的 token 通过校验", () => {
    expect(isValidShareToken(generateShareToken())).toBe(true);
  });

  it("每次生成都不同", () => {
    expect(generateShareToken()).not.toBe(generateShareToken());
  });

  it("拒绝过短或含非法字符的 token", () => {
    expect(isValidShareToken("short")).toBe(false);
    expect(isValidShareToken("../../etc/passwd")).toBe(false);
    expect(isValidShareToken("a".repeat(65))).toBe(false);
  });

  it("sharePath 拼出 /s/ 路径", () => {
    expect(sharePath("abcDEF1234567890_-xy")).toBe("/s/abcDEF1234567890_-xy");
  });

  it("分享排版模式只接受 immersive，其余回落 markdown", () => {
    expect(normalizeShareMode("immersive")).toBe("immersive");
    expect(normalizeShareMode("markdown")).toBe("markdown");
    expect(normalizeShareMode("")).toBe("markdown");
    expect(normalizeShareMode(null)).toBe("markdown");
    expect(normalizeShareMode(undefined)).toBe("markdown");
  });
});
