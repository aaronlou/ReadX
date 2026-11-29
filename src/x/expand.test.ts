import { afterEach, describe, expect, it, vi } from 'vitest';
import { expandPost, findShowMore } from './expand';
import { extractPost } from './extract';
import { mountPost } from '../../playground/fixtures/x-dom';

/**
 * 展开「Show more」。
 *
 * 这段代码的风险不在于"点不到"，而在于**点了却没生效**。X 改结构、
 * 按钮是懒加载的、点击被别的层挡住 —— 任何一条都会让"展开"静默失败，
 * 退化成读半截帖子，而且用户很难发现少读了什么。
 *
 * 所以这里的核心断言是：**只有内容真的变长了才认为成功**。
 */

function timeline(posts: Parameters<typeof mountPost>[1][]) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return posts.map((post) => mountPost(container, post));
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('findShowMore', () => {
  it('认得被折叠的长帖', () => {
    const [post] = timeline([{ id: '1', text: '前半截', truncated: true, fullText: '前半截后半截' }]);
    expect(findShowMore(post!)).not.toBeNull();
  });

  it('普通帖子没有', () => {
    const [post] = timeline([{ id: '1', text: '完整内容' }]);
    expect(findShowMore(post!)).toBeNull();
  });

  it('不会把「Show this thread」当成 Show more', () => {
    // 那个按钮会把页面导航走，点了朗读就断了
    const container = document.createElement('div');
    container.innerHTML = `
      <article data-testid="tweet">
        <div data-testid="tweetText">正文</div>
        <div role="button">Show this thread</div>
      </article>`;
    document.body.appendChild(container);
    const article = container.querySelector('article') as HTMLElement;

    expect(findShowMore(article)).toBeNull();
  });
});

describe('expandPost', () => {
  it('点开之后能读到完整正文', async () => {
    const [post] = timeline([
      { id: '1', text: '前半截', truncated: true, fullText: '前半截后半截，这才是完整内容' },
    ]);

    const before = extractPost(post!).text;
    expect(before).toContain('前半截');

    const result = await expandPost(post!);
    expect(result.expanded).toBe(true);
    expect(extractPost(result.post).text).toContain('完整内容');
  });

  it('没有 Show more 的帖子原样返回，不算展开', async () => {
    const [post] = timeline([{ id: '1', text: '完整内容' }]);
    const result = await expandPost(post!);
    expect(result.expanded).toBe(false);
    expect(result.post).toBe(post);
  });

  it('点了但内容没变长时，如实报告没展开', async () => {
    // 复刻"按钮点了没反应"：这时候必须返回 false，
    // 而不是假装成功然后让上层以为读到了全文
    const container = document.createElement('div');
    container.innerHTML = `
      <article data-testid="tweet">
        <div data-testid="tweetText">半截<div role="button" data-testid="tweet-text-show-more-link">Show more</div></div>
      </article>`;
    document.body.appendChild(container);
    const article = container.querySelector('article') as HTMLElement;

    const result = await expandPost(article, { timeoutMs: 150 });
    expect(result.expanded).toBe(false);
  });

  it('永远不会抛错 —— 点击炸了也只是没展开', async () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <article data-testid="tweet">
        <div data-testid="tweetText">半截<div role="button" data-testid="tweet-text-show-more-link">Show more</div></div>
      </article>`;
    document.body.appendChild(container);
    const article = container.querySelector('article') as HTMLElement;
    const button = article.querySelector('[data-testid="tweet-text-show-more-link"]') as HTMLElement;
    button.click = () => {
      throw new Error('点击被拦住了');
    };

    await expect(expandPost(article, { timeoutMs: 100 })).resolves.toMatchObject({
      expanded: false,
    });
  });

  it('「Show more」这几个字不会被当成正文念出来', () => {
    const [post] = timeline([{ id: '1', text: '前半截', truncated: true, fullText: 'x' }]);
    expect(extractPost(post!).text).not.toContain('Show more');
  });
});
