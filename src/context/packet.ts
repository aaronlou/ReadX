import type { PostData } from '@/x/extract';
import type { ContextPacket, NearbyPost, RecentPost } from './types';

/**
 * 组装上下文包。
 *
 * 这里有个关键取舍：**能本地拼出来的，绝不去网上爬**。
 *
 * 因为 X 上一个人的长 thread 在时间线上是**一条条连续出现**的 ——
 * 你要的"链"，很多时候已经在刚才读过的那几条里了。用滚动缓冲把它们捞出来，
 * 零额外请求、零额外权限，也不会碰 X 的自动化抓取红线。
 *
 * 真需要跨页的对话树时再考虑调 x.com 的接口，那是另一件事。
 */

/** 滚动缓冲最多记多少条 */
export const RECENT_CAPACITY = 20;
/** 每条进 prompt 的文本上限 —— 给 LLM 的是"语境"，不是"全文" */
export const NEARBY_CHARS = 200;
export const MAIN_CHARS = 800;
export const QUOTED_CHARS = 500;
/** 就近帖子取几条 —— 多了 token 涨，判定反而更糊 */
export const NEARBY_LIMIT = 3;

function clip(text: string, limit: number): string {
  const trimmed = text.trim();
  return trimmed.length > limit ? `${trimmed.slice(0, limit)}…` : trimmed;
}

/**
 * 从滚动缓冲里挑出跟当前这条最相关的几条。
 *
 * 优先级是有讲究的：
 *   1. **同一个作者** —— 大概率是同一条 thread 的上一段，语境最强
 *   2. **引用的是同一条帖子** —— 同一话题下的讨论
 *   3. 最近几条 —— 兜底，有总比没有强
 *
 * 每组都取**最近的那几条**（thread 越靠近当前越相关），并保持时间正序 ——
 * 送进 prompt 时读起来才连贯。
 */
export function pickNearby(
  current: PostData,
  recent: readonly RecentPost[],
  limit = NEARBY_LIMIT,
): NearbyPost[] {
  const pool = recent.filter((item) => item.id !== current.id);
  const picked: NearbyPost[] = [];
  const used = new Set<string>();

  /** candidates 已经是时间正序；只取最后 limit 条（即最近的） */
  const take = (candidates: readonly RecentPost[], why: NearbyPost['why'], room: number) => {
    for (const item of candidates.slice(-room)) {
      if (picked.length >= limit) return;
      if (used.has(item.id)) continue;
      const text = clip(item.text || item.quotedText, NEARBY_CHARS);
      if (!text) continue;
      used.add(item.id);
      picked.push({ author: item.author, text, why });
    }
  };

  // 1. 同作者（thread 段落）
  take(
    pool.filter((item) => item.handle && item.handle === current.handle),
    'sameAuthor',
    limit,
  );

  // 2. 引用了同一条帖子 —— 拿不到被引用帖的 id，用正文当指纹
  const quoteKey = current.quotedText.trim();
  if (quoteKey && picked.length < limit) {
    take(
      pool.filter((item) => item.quotedText.trim() === quoteKey),
      'sameQuote',
      limit - picked.length,
    );
  }

  // 3. 兜底：最近几条
  if (picked.length < limit) {
    take(pool, 'recent', limit - picked.length);
  }

  // 组内已经是时间正序；跨组之间不重排 —— 同一 thread 的几条必须连着
  return picked;
}

export interface PacketInput {
  post: PostData;
  recent: readonly RecentPost[];
  quotedAuthor?: { author: string; handle: string };
  interests: string;
  gistLang: string;
}

export function buildContextPacket(input: PacketInput): ContextPacket {
  const { post, recent, quotedAuthor, interests, gistLang } = input;

  const packet: ContextPacket = {
    postId: post.id,
    main: {
      author: post.author,
      handle: post.handle,
      text: clip(post.text, MAIN_CHARS),
      replyTo: post.replyTo,
      threadHead: post.threadHead,
    },
    nearby: pickNearby(post, recent),
    interests,
    gistLang,
  };

  if (post.quotedText.trim()) {
    packet.quoted = {
      author: quotedAuthor?.author ?? '',
      handle: quotedAuthor?.handle ?? '',
      text: clip(post.quotedText, QUOTED_CHARS),
    };
  }

  return packet;
}

/** 把一条帖子压成滚动缓冲里的一格 */
export function toRecent(post: PostData): RecentPost {
  return {
    id: post.id,
    author: post.author,
    handle: post.handle,
    text: clip(post.text, MAIN_CHARS),
    quotedText: clip(post.quotedText, QUOTED_CHARS),
    replyTo: post.replyTo,
  };
}

/** 往缓冲里塞一条，超容量就丢最旧的 */
export function pushRecent(buffer: RecentPost[], item: RecentPost): RecentPost[] {
  const next = buffer.filter((existing) => existing.id !== item.id || !item.id);
  next.push(item);
  return next.slice(-RECENT_CAPACITY);
}
