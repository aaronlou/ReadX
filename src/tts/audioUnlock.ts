/**
 * 等一次真实的用户手势。
 *
 * Chrome 的自动播放策略：页面**没有过用户交互**时，`audio.play()` 会抛
 * `NotAllowedError`。而 ReadX 有两种启动方式根本不会给页面任何手势：
 *
 *   - 快捷键（`chrome.commands`）：事件由 background 派发，页面收不到
 *   - popup 里点播放：手势落在扩展页面上，不是当前标签页
 *
 * 之前的处理是直接**降级到系统语音** —— 用户看到的是"点了没反应 /
 * 读一条就停 / 悄悄变回机器音"，完全不知道点一下页面就好了。
 *
 * 这里改成：等用户点一下页面再重试。等不到（比如用户走开了）才放弃。
 */

const GESTURE_EVENTS = ['pointerdown', 'mousedown', 'touchstart', 'keydown'] as const;

export function waitForUserGesture(timeoutMs = 20_000): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      for (const event of GESTURE_EVENTS) {
        window.removeEventListener(event, onGesture, true);
      }
      clearTimeout(timer);
      resolve(ok);
    };

    const onGesture = () => finish(true);

    // 捕获阶段挂，避免页面自己 stopPropagation 把事件吃掉
    for (const event of GESTURE_EVENTS) {
      window.addEventListener(event, onGesture, true);
    }
    const timer = setTimeout(() => finish(false), timeoutMs);
  });
}
