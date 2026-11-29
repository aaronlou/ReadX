import { describe, expect, it } from 'vitest';
import { THRESHOLDS, clampScore, decide, fallbackJudgement, parseJudgement } from './decide';

/**
 * 判定容错 + 三档决策。
 *
 * 这块的每条规则都关系到"会不会把用户想看的内容静默吞掉"，所以边界值
 * 全部单独测了一遍。核心原则：**判不出来就多读，绝不静默跳过。**
 */

describe('decide', () => {
  it('宽松档永不跳过 —— 最差也只是读一句要点', () => {
    // skipBelow 是 0，而最低分就是 0，所以 `score < 0` 永远不成立
    for (let score = 0; score <= 5; score += 1) {
      expect(decide(score, 'loose')).not.toBe('skip');
    }
  });

  it('平衡档：低分跳过、中间读要点、高分全文', () => {
    expect(decide(0, 'balanced')).toBe('skip');
    expect(decide(1, 'balanced')).toBe('skip');
    expect(decide(2, 'balanced')).toBe('gist');
    expect(decide(3, 'balanced')).toBe('gist');
    expect(decide(4, 'balanced')).toBe('full');
    expect(decide(5, 'balanced')).toBe('full');
  });

  it('严格档只在 5 分时读全文', () => {
    expect(decide(2, 'strict')).toBe('skip');
    expect(decide(3, 'strict')).toBe('gist');
    expect(decide(4, 'strict')).toBe('gist');
    expect(decide(5, 'strict')).toBe('full');
  });

  it('分数是 NaN 时按 3 分处理（读全文方向）', () => {
    expect(decide(Number.NaN, 'balanced')).toBe('gist');
    expect(decide(Number.NaN, 'loose')).toBe('full');
  });

  it('三档的阈值顺序是单调的', () => {
    expect(THRESHOLDS.strict.skipBelow).toBeGreaterThanOrEqual(THRESHOLDS.balanced.skipBelow);
    expect(THRESHOLDS.balanced.skipBelow).toBeGreaterThanOrEqual(THRESHOLDS.loose.skipBelow);
  });
});

describe('clampScore', () => {
  it('越界会被夹到 0-5', () => {
    expect(clampScore(99)).toBe(5);
    expect(clampScore(-3)).toBe(0);
  });

  it('非数字回落到 3 —— 宁可多读一条', () => {
    expect(clampScore(undefined)).toBe(3);
    expect(clampScore(null)).toBe(3);
    expect(clampScore('abc')).toBe(3);
  });

  it('小数四舍五入', () => {
    expect(clampScore(3.4)).toBe(3);
    expect(clampScore(3.6)).toBe(4);
  });
});

describe('parseJudgement', () => {
  const postId = 'p1';

  it('正常 JSON', () => {
    const result = parseJudgement('{"topics":["ai"],"score":4,"gist":"要点","reason":"有实质内容"}', postId);
    expect(result).toMatchObject({ postId, topics: ['ai'], score: 4, gist: '要点' });
    expect(result.degraded).toBeUndefined();
  });

  it('模型把 JSON 包在 markdown 代码块里也能读', () => {
    const raw = '```json\n{"topics":["product"],"score":5,"gist":"g","reason":"r"}\n```';
    expect(parseJudgement(raw, postId).score).toBe(5);
  });

  it('JSON 前后带一句解释也能读', () => {
    const raw = '好的，这是判定：{"topics":[],"score":2,"gist":"g","reason":"r"} 完毕';
    expect(parseJudgement(raw, postId).score).toBe(2);
  });

  it('不认识的 topic 直接丢掉，不报错', () => {
    const raw = '{"topics":["ai","crypto","growth"],"score":3}';
    expect(parseJudgement(raw, postId).topics).toEqual(['ai', 'growth']);
  });

  it('topic 重复会去重', () => {
    const raw = '{"topics":["ai","ai"],"score":3}';
    expect(parseJudgement(raw, postId).topics).toEqual(['ai']);
  });

  it('缺字段时给安全默认值', () => {
    const result = parseJudgement('{}', postId);
    expect(result.score).toBe(3);
    expect(result.gist).toBe('');
    expect(result.topics).toEqual([]);
  });

  it('完全不是 JSON 时兜底成 3 分（读全文），不是 0 分（跳过）', () => {
    const result = parseJudgement('我无法判断', postId);
    expect(result.score).toBe(3);
    expect(result.degraded).toBe(true);
  });

  it('空响应同样兜底', () => {
    expect(parseJudgement('', postId).degraded).toBe(true);
  });

  it('超长 gist 会被截断', () => {
    const raw = JSON.stringify({ topics: [], score: 3, gist: 'x'.repeat(500) });
    expect(parseJudgement(raw, postId).gist.length).toBeLessThanOrEqual(200);
  });
});

describe('fallbackJudgement', () => {
  it('兜底永远不是"跳过"', () => {
    const judgement = fallbackJudgement('p', 'network down');
    expect(judgement.score).toBe(3);
    expect(judgement.degraded).toBe(true);
  });
});
