import { statusIdOf } from './extract';

/**
 * 展开被折叠的长帖。
 *
 * X 上超过一定长度的帖子在时间线里只显示前半截，末尾挂一个「Show more」。
 * 不展开的话，我们读到的是**半句话**，而且还会把「Show more」两个字念出来。
 *
 * 这里的做法是**真的点一下**（和用户自己点完全一样，不碰 X 的接口），
 * 然后**验证内容确实变长了**才继续 —— 盲点一下然后假设它生效，
 * 会在 X 改结构时静默退化成"读半截"，那种 bug 很难发现。
 */

/** X 给这个链接的 testid；真改了就靠下面的文字兜底 */
const SHOW_MORE_TESTID = 'tweet-text-show-more-link';

/**
 * 只认「Show more」本身。
 *
 * ⚠️ **不要匹配「Show this thread」** —— 那个会把页面导航走，
 * 朗读直接就断了。两者长得像，但性质完全不同。
 */
const SHOW_MORE_TEXT = /^(Show more|显示更多|もっと見る|더 보기|Afficher plus|Mostrar más)$/i;

const POLL_INTERVAL_MS = 50;
const DEFAULT_TIMEOUT_MS = 900;

/** 帖子的正文节点（排除引用帖里的那个） */
function contentNode(post: HTMLElement): HTMLElement | null {
  const nodes = [...post.querySelectorAll<HTMLElement>('[data-testid="tweetText"]')];
  return nodes.find((el) => !el.closest('[data-testid="quoteTweet"]')) ?? null;
}

function contentLength(post: HTMLElement): number {
  return contentNode(post)?.textContent?.length ?? 0;
}

/**
 * 找到「Show more」。
 *
 * 优先用 testid —— 它稳。但 X 隔三差五改结构，所以保留一条按文字找的退路：
 * 宁可找不到（退化成读半截），也不要因为选择器失效就整个功能失效。
 */
export function findShowMore(post: HTMLElement): HTMLElement | null {
  const byTestId = post.querySelector<HTMLElement>(`[data-testid="${SHOW_MORE_TESTID}"]`);
  if (byTestId) return byTestId;

  for (const candidate of post.querySelectorAll<HTMLElement>('[role="button"], a[role="link"]')) {
    if (SHOW_MORE_TEXT.test((candidate.textContent ?? '').trim())) return candidate;
  }
  return null;
}

/**
 * 点击后 X 可能整个重建这个 article 节点，旧引用就悬空了。
 * 用 status id 重新找回来 —— 找不到就返回原节点（后续逻辑会退化成读现有内容）。
 */
function resolve(post: HTMLElement): HTMLElement {
  if (post.isConnected) return post;

  const id = statusIdOf(post);
  if (!id) return post;

  const anchor = document.querySelector(`a[href*="/status/${id}"]`);
  const article = anchor?.closest('article[data-testid="tweet"]');
  return article instanceof HTMLElement ? article : post;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface ExpandResult {
  /** 展开后的帖子节点（可能已经不是传进来的那个了） */
  post: HTMLElement;
  /** 真的展开了吗 */
  expanded: boolean;
}

/**
 * 有「Show more」就点开，并等到内容确实变长。
 *
 * 没有折叠、点击失败、等超时 —— 都返回 `expanded: false` 和当前节点，
 * 调用方照常读现有内容。**这个方法永远不会抛错。**
 */
export async function expandPost(
  post: HTMLElement,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<ExpandResult> {
  const link = findShowMore(post);
  if (!link) return { post, expanded: false };

  const before = contentLength(post);
  try {
    link.click();
  } catch {
    return { post, expanded: false };
  }

  const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  while (Date.now() < deadline) {
    if (options.signal?.aborted) return { post: resolve(post), expanded: false };
    await sleep(POLL_INTERVAL_MS);

    const target = resolve(post);
    // 内容变长，或者「Show more」消失了（有的实现是直接换掉整段），都算成功
    if (contentLength(target) > before || !findShowMore(target)) {
      return { post: target, expanded: true };
    }
  }

  return { post: resolve(post), expanded: false };
}
