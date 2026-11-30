import { describe, expect, it } from "vitest";
import {
  VERSION_MIN_INTERVAL_MS,
  shouldSnapshot,
} from "@/lib/notes/versions";

const NOW = new Date("2026-11-25T10:00:00.000Z");

describe("shouldSnapshot", () => {
  it("未发生变化时不写快照", () => {
    expect(
      shouldSnapshot({
        changed: false,
        hasVersion: false,
        lastCreatedAt: null,
        now: NOW,
      })
    ).toBe(false);
  });

  it("首次保存且内容变化时写快照", () => {
    expect(
      shouldSnapshot({
        changed: true,
        hasVersion: false,
        lastCreatedAt: null,
        now: NOW,
      })
    ).toBe(true);
  });

  it("距上一条版本满 5 分钟时写快照", () => {
    expect(
      shouldSnapshot({
        changed: true,
        hasVersion: true,
        lastCreatedAt: NOW.getTime() - VERSION_MIN_INTERVAL_MS,
        now: NOW,
      })
    ).toBe(true);
  });

  it("距上一条版本不足 5 分钟时跳过", () => {
    expect(
      shouldSnapshot({
        changed: true,
        hasVersion: true,
        lastCreatedAt: NOW.getTime() - VERSION_MIN_INTERVAL_MS + 1,
        now: NOW,
      })
    ).toBe(false);
  });

  it("支持 Date 入参", () => {
    expect(
      shouldSnapshot({
        changed: true,
        hasVersion: true,
        lastCreatedAt: new Date(NOW.getTime() - VERSION_MIN_INTERVAL_MS),
        now: NOW,
      })
    ).toBe(true);
  });

  it("时钟回拨（now 早于上一条版本）时跳过", () => {
    expect(
      shouldSnapshot({
        changed: true,
        hasVersion: true,
        lastCreatedAt: NOW.getTime() + 1000,
        now: NOW,
      })
    ).toBe(false);
  });
});
