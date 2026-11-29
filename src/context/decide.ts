import type { Judgement, Topic } from './types';
import { isTopic } from './types';

/**
 * 判定结果 → 该怎么读。
 *
 * 三档阈值都故意留了"中间带"：绝大多数帖子的信息量是"有一点但不值得念
 * 三十秒"，把它们压成一句要点，比粗暴地二选一（全读 / 全跳）实用得多。
 */

export type FilterMode = 'strict' | 'balanced' | 'loose';
export type ReadAction = 'skip' | 'gist' | 'full';

export interface Threshold {
  /** 低于这个分直接跳过 */
  skipBelow: number;
  /** 大于等于这个分读全文；中间地带只读要点 */
  fullFrom: number;
}

export const THRESHOLDS: Record<FilterMode, Threshold> = {
  // 只读高分帖。适合时间线很吵的时候
  strict: { skipBelow: 3, fullFrom: 5 },
  // 默认：低分跳过、中间读要点、高分读全文
  balanced: { skipBelow: 2, fullFrom: 4 },
  // 几乎都读，只是把没信息量的压成一句 —— skipBelow 为 0 意味着**永不跳过**
  loose: { skipBelow: 0, fullFrom: 3 },
};

export const DEFAULT_FILTER_MODE: FilterMode = 'balanced';

export function isFilterMode(value: unknown): value is FilterMode {
  return value === 'strict' || value === 'balanced' || value === 'loose';
}

/**
 * 决定这条怎么读。
 *
 * 注意 `loose` 的 skipBelow 是 0 —— 分数最低是 0，`score < 0` 永远不成立，
 * 所以宽松档**一条都不会跳过**，最差也只是读一句要点。这是有意的：
 * 用户选宽松档，要的就是"别漏东西"。
 */
export function decide(score: number, mode: FilterMode): ReadAction {
  const threshold = THRESHOLDS[mode] ?? THRESHOLDS[DEFAULT_FILTER_MODE];
  const value = Number.isFinite(score) ? score : 3;

  if (value < threshold.skipBelow) return 'skip';
  if (value >= threshold.fullFrom) return 'full';
  return 'gist';
}

/**
 * 0-5 之间；**取不到有效数字时回落到 3**（读全文），绝不回落成 0。
 *
 * ⚠️ 不能简单地 `Number(value)`：`Number(null)` 是 0、`Number('')` 也是 0，
 * 而 0 分在平衡档下意味着**跳过**。LLM 少给一个字段就会静默吞掉一条帖子 ——
 * 这正是这个功能最不能出的错。
 */
export function clampScore(value: unknown): number {
  let numeric: number;
  if (typeof value === 'number') {
    numeric = value;
  } else if (typeof value === 'string' && value.trim()) {
    numeric = Number(value);
  } else {
    return 3;
  }
  if (!Number.isFinite(numeric)) return 3;
  return Math.max(0, Math.min(5, Math.round(numeric)));
}

/** 解析失败时的兜底判定 —— 3 分意味着按"读全文"处理 */
export function fallbackJudgement(postId: string, reason: string): Judgement {
  return { postId, topics: [], score: 3, gist: '', reason, degraded: true };
}

/**
 * 解析 LLM 返回的 JSON。
 *
 * **容错是这段代码的主要职责。** LLM 会返回带 markdown 代码块的 JSON、
 * 越界的分数、不认识的 topic、空的 gist —— 每一种都不能让整条帖子读不下去。
 * 最关键的是：解析失败时给 3 分（读全文），而不是 0 分（跳过）。
 * 判不出来最多是多读一点，静默吞掉内容才是真正的问题。
 */
export function parseJudgement(raw: string, postId: string): Judgement {
  const text = String(raw ?? '').trim();
  if (!text) return fallbackJudgement(postId, 'empty response');

  // 模型常常把 JSON 包在 ```json 里，或者前后带一句解释 —— 抠出第一个对象
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return fallbackJudgement(postId, 'no json object');

  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return fallbackJudgement(postId, 'invalid json');
  }

  if (!parsed || typeof parsed !== 'object') return fallbackJudgement(postId, 'not an object');
  const record = parsed as Record<string, unknown>;

  const topics: Topic[] = Array.isArray(record.topics)
    ? (record.topics.filter(isTopic) as Topic[])
    : [];

  return {
    postId,
    topics: [...new Set(topics)],
    score: clampScore(record.score),
    gist: typeof record.gist === 'string' ? record.gist.trim().slice(0, 200) : '',
    reason: typeof record.reason === 'string' ? record.reason.trim().slice(0, 200) : '',
  };
}
