// 笔记版本快照策略。
//
// 自动保存每 1.2s 就可能落库一次，如果每次都写 NoteVersion，版本列表会被
// 高频草稿淹没。规则：正文 / 标题确实变化时才考虑快照，且距上一条版本不足
// VERSION_MIN_INTERVAL_MS 时跳过；每篇最多保留 VERSION_MAX_PER_NOTE 条。
export const VERSION_MIN_INTERVAL_MS = 5 * 60 * 1000;
export const VERSION_MAX_PER_NOTE = 50;

export interface SnapshotInput {
  /** 本次 PATCH 是否真的改变了标题或正文 */
  changed: boolean;
  /** 该笔记是否已有历史版本 */
  hasVersion: boolean;
  /** 最近一条版本的创建时间；hasVersion 为 true 时应提供 */
  lastCreatedAt: Date | number | null;
  now: Date | number;
}

/** 是否应该为这次保存写入一条「旧内容」快照 */
export function shouldSnapshot({
  changed,
  hasVersion,
  lastCreatedAt,
  now,
}: SnapshotInput): boolean {
  if (!changed) return false;
  if (!hasVersion || lastCreatedAt === null) return true;

  const last =
    lastCreatedAt instanceof Date ? lastCreatedAt.getTime() : lastCreatedAt;
  const current = now instanceof Date ? now.getTime() : now;
  return current - last >= VERSION_MIN_INTERVAL_MS;
}
