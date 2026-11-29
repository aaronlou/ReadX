import { describe, expect, it } from 'vitest';
import {
  MAIN_CHARS,
  NEARBY_CHARS,
  NEARBY_LIMIT,
  RECENT_CAPACITY,
  buildContextPacket,
  pickNearby,
  pushRecent,
  toRecent,
} from './packet';
import type { RecentPost } from './types';
import type { PostData } from '@/x/extract';

/**
 * 上下文包组装。
 *
 * 这块的意义：X 上大量帖子本身只是一句「完全同意」，单看判不出任何东西。
 * 语境拼错了，LLM 的判定就全是噪音 —— 而它又直接决定读不读、读多少。
 */

function post(overrides: Partial<PostData> = {}): PostData {
  return {
    id: '1',
    author: 'Alice',
    handle: 'alice',
    text: '正文',
    quotedText: '',
    domLang: 'zh',
    linkHosts: [],
    isAd: false,
    isEmpty: false,
    element: null as unknown as HTMLElement,
    ...overrides,
  };
}

function recent(id: string, overrides: Partial<RecentPost> = {}): RecentPost {
  return {
    id,
    author: 'Alice',
    handle: 'alice',
    text: `正文${id}`,
    quotedText: '',
    ...overrides,
  };
}

describe('pickNearby', () => {
  it('同一个作者的连续帖子排最前 —— 那是 thread 的上一段', () => {
    const current = post({ id: 'c', handle: 'alice' });
    const buffer = [recent('a', { handle: 'bob' }), recent('b', { handle: 'alice' })];

    const picked = pickNearby(current, buffer);

    expect(picked[0]?.why).toBe('sameAuthor');
    expect(picked[0]?.text).toContain('b');
  });

  it('引用同一条帖子的排第二', () => {
    const current = post({ id: 'c', handle: 'alice', quotedText: '同一条引用' });
    const buffer = [recent('a', { handle: 'bob', quotedText: '同一条引用' })];

    const picked = pickNearby(current, buffer);

    expect(picked[0]?.why).toBe('sameQuote');
  });

  it('什么关系都没有时，拿最近的几条兜底', () => {
    const current = post({ id: 'c', handle: 'alice' });
    const buffer = [recent('a', { handle: 'bob' }), recent('b', { handle: 'carol' })];

    const picked = pickNearby(current, buffer);

    expect(picked.every((item) => item.why === 'recent')).toBe(true);
    expect(picked).toHaveLength(2);
  });

  it('最多取 3 条', () => {
    const current = post({ id: 'z' });
    const buffer = Array.from({ length: 10 }, (_, i) => recent(String(i), { handle: 'bob' }));

    expect(pickNearby(current, buffer)).toHaveLength(NEARBY_LIMIT);
  });

  it('不把当前这条自己算进语境', () => {
    const current = post({ id: 'same', handle: 'alice' });
    const buffer = [recent('same', { handle: 'alice' })];

    expect(pickNearby(current, buffer)).toHaveLength(0);
  });

  it('同一条不会被重复使用', () => {
    const current = post({ id: 'c', handle: 'alice', quotedText: 'Q' });
    const buffer = [recent('a', { handle: 'alice', quotedText: 'Q' })];

    expect(pickNearby(current, buffer)).toHaveLength(1);
  });

  it('长文本会被截断 —— 给 LLM 的是语境，不是全文', () => {
    const current = post({ id: 'c' });
    const buffer = [recent('a', { text: 'x'.repeat(NEARBY_CHARS * 3) })];

    const picked = pickNearby(current, buffer);
    expect(picked[0]?.text.length).toBeLessThanOrEqual(NEARBY_CHARS + 1);
  });

  it('空文本的条目会被跳过', () => {
    const current = post({ id: 'c' });
    const buffer = [recent('a', { text: '', quotedText: '' })];

    expect(pickNearby(current, buffer)).toHaveLength(0);
  });
});

describe('buildContextPacket', () => {
  it('主帖、引用帖、回复对象、thread 标记都要带进去', () => {
    const packet = buildContextPacket({
      post: post({ replyTo: 'bob', threadHead: true, quotedText: '被引用的内容' }),
      recent: [],
      quotedAuthor: { author: 'Bob', handle: 'bob' },
      interests: 'AI 基础设施',
      gistLang: 'zh',
    });

    expect(packet.main.replyTo).toBe('bob');
    expect(packet.main.threadHead).toBe(true);
    expect(packet.quoted?.text).toBe('被引用的内容');
    expect(packet.quoted?.handle).toBe('bob');
    expect(packet.interests).toBe('AI 基础设施');
    expect(packet.gistLang).toBe('zh');
  });

  it('没有引用帖时不给 quoted 字段', () => {
    const packet = buildContextPacket({
      post: post(),
      recent: [],
      interests: '',
      gistLang: 'zh',
    });
    expect(packet.quoted).toBeUndefined();
  });

  it('主帖超过上限会截断', () => {
    const packet = buildContextPacket({
      post: post({ text: 'y'.repeat(MAIN_CHARS * 2) }),
      recent: [],
      interests: '',
      gistLang: 'zh',
    });
    expect(packet.main.text.length).toBeLessThanOrEqual(MAIN_CHARS + 1);
  });
});

describe('pushRecent / toRecent', () => {
  it('超过容量丢最旧的', () => {
    let buffer: RecentPost[] = [];
    for (let i = 0; i < RECENT_CAPACITY + 5; i += 1) {
      buffer = pushRecent(buffer, recent(String(i)));
    }
    expect(buffer).toHaveLength(RECENT_CAPACITY);
    expect(buffer[0]?.id).toBe('5');
  });

  it('同一个 id 不会重复入队', () => {
    let buffer: RecentPost[] = [];
    buffer = pushRecent(buffer, recent('a'));
    buffer = pushRecent(buffer, recent('a'));
    expect(buffer).toHaveLength(1);
  });

  it('把 PostData 压成 RecentPost 时丢掉 DOM 节点', () => {
    const compact = toRecent(post());
    expect(compact).not.toHaveProperty('element');
    expect(compact.id).toBe('1');
  });
});
