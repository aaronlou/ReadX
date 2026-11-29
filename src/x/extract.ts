import { SELECTORS, pick, pickAll } from './selectors';

/** 从一条帖子里抽出来的、朗读需要的一切 */
export interface PostData {
  /** status id，取不到时为空字符串 */
  id: string;
  author: string;
  handle: string;
  /** 正文：emoji 已还原成字符，媒体/卡片已剔除 */
  text: string;
  /** 引用帖正文，没有则为空 */
  quotedText: string;
  /** X 自己标在正文节点上的 lang，最可靠 */
  domLang: string | null;
  /**
   * 这条是在回复谁（handle）。
   *
   * ⚠️ 这个信息 X 没有稳定的 data-testid，所以是从帖子开头的一段文本里
   * 用正则捞的。**取不到就是 undefined，绝不抛错** —— 上下文少一点，
   * 也比因为一个可有可无的字段把整条帖子读崩强。
   */
  replyTo?: string;
  /** 带「Show this thread」标记 —— 说明作者还有后续，这条只是开头 */
  threadHead?: boolean;
  /** 外链域名（只要域名，不要 URL）—— 用来识别「只有链接没有评论」的帖子 */
  linkHosts: string[];
  isAd: boolean;
  /** 整条帖子没有任何可读文字（纯图片/视频） */
  isEmpty: boolean;
  element: HTMLElement;
}

/** 正文里需要整块跳过的子树 */
const SKIP_TESTIDS = new Set([
  'tweetPhoto',
  'videoPlayer',
  'card.wrapper',
  'tweetText', // 嵌套的引用帖正文，由外层单独抽取
  // 「Show more」是个按钮，不是正文 —— 不跳过的话会把它念出来
  'tweet-text-show-more-link',
]);

/**
 * X 把 emoji 渲染成 `<img alt="😀">`，`innerText` 拿不到，
 * 所以必须自己走一遍 DOM：文本节点取 textContent，img 取 alt。
 */
function readRichText(root: HTMLElement): string {
  const parts: string[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.nodeValue ?? '');
      return;
    }
    if (!(node instanceof HTMLElement)) return;

    if (node !== root) {
      const testid = node.dataset.testid;
      if (testid && SKIP_TESTIDS.has(testid)) return;
    }

    if (node.tagName === 'IMG') {
      const alt = node.getAttribute('alt');
      if (alt) parts.push(alt);
      return;
    }
    if (node.tagName === 'BR') {
      parts.push('\n');
      return;
    }

    for (const child of node.childNodes) walk(child);
  };

  walk(root);
  return normalizeWhitespace(parts.join(''));
}

function normalizeWhitespace(s: string): string {
  return s
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 取出属于「这一条帖子自己」的正文节点。
 * 引用帖是嵌套结构，必须把它单独挑出来，否则会把引用的内容当成正文读。
 */
function ownTextNodes(post: HTMLElement): { main: HTMLElement | null; quoted: HTMLElement | null } {
  const all = pickAll<HTMLElement>(post, SELECTORS.text).filter((el) => {
    if (el.closest('[data-testid="quoteTweet"]')) return true;
    const owner = el.closest('article[data-testid="tweet"], article[role="article"]');
    return owner === post;
  });

  const main = all.find((el) => !el.closest('[data-testid="quoteTweet"]')) ?? null;
  const quoted = all.find((el) => !!el.closest('[data-testid="quoteTweet"]')) ?? null;
  return { main, quoted };
}

function extractAuthor(post: HTMLElement): { author: string; handle: string } {
  const box = pick<HTMLElement>(post, SELECTORS.userName);
  if (!box) return { author: '', handle: '' };

  const links = [...box.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')];

  // 第一个有文字的链接就是显示名；@handle 是纯 /username 形式的那个
  const nameLink = links.find((a) => (a.textContent ?? '').trim().length > 0);
  const author = (nameLink?.textContent ?? (box.textContent ?? '').split('\n')[0] ?? '').trim();

  const handleHref = links
    .map((a) => a.getAttribute('href') ?? '')
    .find((href) => /^\/[A-Za-z0-9_]+$/.test(href));

  return { author, handle: handleHref ? handleHref.slice(1) : '' };
}

/** 从帖子的永久链接里拿到 status id（最稳定的帖子身份标识） */
export function statusIdOf(post: HTMLElement): string | null {
  const timeEl = post.querySelector('time');
  const href = timeEl?.closest('a')?.getAttribute('href')
    ?? post.querySelector('a[href*="/status/"]')?.getAttribute('href')
    ?? '';
  return href.match(/\/status\/(\d+)/)?.[1] ?? null;
}

/** 帖子开头那一小段文本 —— 回复标记和线程标记都在这里 */
function headText(post: HTMLElement): string {
  // 用 textContent 而不是 innerText：后者会强制布局，而这条路径在预取里
  // 每条帖子都要跑一次。只取开头 240 字符，足够覆盖这两个标记。
  return (post.textContent ?? '').slice(0, 240);
}

/** 「回复给 @x」——X 没有稳定选择器，只能从文本里捞 */
export function replyTargetOf(post: HTMLElement): string | undefined {
  return headText(post).match(/(?:Replying to|回复给)\s*@([A-Za-z0-9_]+)/)?.[1];
}

/** 这条是不是一个 thread 的开头（后面还有作者的后续） */
export function isThreadHead(post: HTMLElement): boolean {
  return /Show this thread|显示这条推文串|查看整个话题/i.test(headText(post));
}

/** 外链域名，排除 X 自己的站内链接 */
export function linkHostsOf(post: HTMLElement): string[] {
  const hosts = new Set<string>();
  for (const anchor of post.querySelectorAll('a[href^="http"]')) {
    try {
      const host = new URL(anchor.getAttribute('href') ?? '').hostname.replace(/^www\./, '');
      if (!/(^|\.)(x|twitter)\.com$/.test(host)) hosts.add(host);
    } catch {
      /* 非法 URL 直接跳过 */
    }
  }
  return [...hosts].slice(0, 3);
}

export function extractPost(post: HTMLElement): PostData {
  const { main, quoted } = ownTextNodes(post);
  const text = main ? readRichText(main) : '';
  const quotedText = quoted ? readRichText(quoted) : '';
  const { author, handle } = extractAuthor(post);

  return {
    id: statusIdOf(post) ?? '',
    author,
    handle,
    text,
    quotedText,
    domLang: main?.getAttribute('lang') ?? null,
    replyTo: replyTargetOf(post),
    threadHead: isThreadHead(post),
    linkHosts: linkHostsOf(post),
    isAd: !!post.closest('[data-testid="placementTracking"]'),
    isEmpty: !text && !quotedText,
    element: post,
  };
}
