import { afterEach, describe, expect, it, vi } from 'vitest';
import { waitForUserGesture } from './audioUnlock';

/**
 * 等用户手势解锁自动播放。
 *
 * 这条路径以前是"直接降级到系统语音"——用户看到的是"点了没反应"或
 * "读一条就停"，完全不知道点一下页面就好。现在改成等手势。
 */

describe('waitForUserGesture', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('用户点一下就立刻返回 true', async () => {
    const promise = waitForUserGesture(5000);
    window.dispatchEvent(new Event('pointerdown'));
    await expect(promise).resolves.toBe(true);
  });

  it('键盘也算手势 —— 用快捷键启动的人按任意键就该恢复', async () => {
    const promise = waitForUserGesture(5000);
    window.dispatchEvent(new Event('keydown'));
    await expect(promise).resolves.toBe(true);
  });

  it('触摸也算', async () => {
    const promise = waitForUserGesture(5000);
    window.dispatchEvent(new Event('touchstart'));
    await expect(promise).resolves.toBe(true);
  });

  it('等不到手势就超时返回 false，不会永远挂着', async () => {
    vi.useFakeTimers();
    const promise = waitForUserGesture(1000);
    await vi.advanceTimersByTimeAsync(1100);
    await expect(promise).resolves.toBe(false);
  });

  it('只认第一次，重复触发不会出错', async () => {
    const promise = waitForUserGesture(5000);
    window.dispatchEvent(new Event('pointerdown'));
    window.dispatchEvent(new Event('pointerdown'));
    window.dispatchEvent(new Event('keydown'));
    await expect(promise).resolves.toBe(true);
  });
});
