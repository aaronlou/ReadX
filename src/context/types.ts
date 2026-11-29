/**
 * 上下文包：判断一条帖子值不值得读、值不值得细读所需的全部材料。
 *
 * 为什么需要它：X 上大量帖子本身只是**一句评论**——「完全同意」「This 👇」。
 * 单看这句话什么也判不出来，真正的信息在它引用的帖子、它回复的对象、
 * 以及它前后那几条同一话题的帖子里。
 */

/** 三条线 —— 用户关心的方向 */
export type Topic = 'ai' | 'product' | 'growth';

export const TOPICS: readonly Topic[] = ['ai', 'product', 'growth'];

export function isTopic(value: unknown): value is Topic {
  return typeof value === 'string' && (TOPICS as readonly string[]).includes(value);
}

/** 滚动缓冲里的一条 —— 只留判定需要的东西，不持有 DOM 节点 */
export interface RecentPost {
  id: string;
  author: string;
  handle: string;
  text: string;
  quotedText: string;
  replyTo?: string;
}

/** 就近帖子与当前这条的关系 */
export type NearbyReason = 'sameAuthor' | 'sameQuote' | 'recent';

export interface NearbyPost {
  author: string;
  text: string;
  why: NearbyReason;
}

/** 送进 LLM 的上下文包 */
export interface ContextPacket {
  postId: string;
  main: { author: string; handle: string; text: string; replyTo?: string; threadHead?: boolean };
  quoted?: { author: string; handle: string; text: string };
  nearby: NearbyPost[];
  /** 用户填的三条线偏好（原样拼进 prompt） */
  interests: string;
  /** 要点用什么语言写 —— 跟着朗读语言走 */
  gistLang: string;
}

/** LLM 的判定 */
export interface Judgement {
  postId: string;
  topics: Topic[];
  /** 0-5，对用户那三条线的相关度 */
  score: number;
  /** 一句话要点 —— 「要点模式」念的就是它 */
  gist: string;
  /** 为什么给这个分（给用户解释、也方便调试 prompt） */
  reason: string;
  /** 解析失败等兜底情况会置为 true，面板上要说清楚 */
  degraded?: boolean;
}
