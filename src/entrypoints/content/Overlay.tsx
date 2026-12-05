import { useEffect, useRef, useState } from 'react';
import type { Reader } from '@/core/reader';
import { t } from '@/i18n';
import type { FilterMode } from '@/settings';
import {
  MIN_POST_CHARS_CHOICES,
  patchSettings,
  watchSettings,
  type ReadXSettings,
} from '@/settings';
import { LANGUAGE_CHOICES, languageLabel, toApiCode } from '@/translate/languages';
import type { ReaderSnapshot } from '@/types';

/**
 * 用户要求翻译成某语言，但这条帖子最终不是那个语言 ——
 * 说明走了降级读原文，面板上要给个显眼的提示。
 */
function wantsTranslation(readingLang: string, spokenLang: string): boolean {
  if (!readingLang || readingLang === 'auto') return false;
  if (!spokenLang) return false;
  return toApiCode(spokenLang) !== toApiCode(readingLang);
}

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

const STATE_LABEL: Record<ReaderSnapshot['state'], string> = {
  idle: t('overlay_stateIdle'),
  loading: t('overlay_stateLocating'),
  speaking: t('overlay_stateSpeaking'),
  paused: t('overlay_statePaused'),
  error: t('overlay_stateError'),
  'need-language-pack': t('overlay_stateNeedLanguagePack'),
};

/** 语言检测来源，跟在语言代码后面的那个小字 */
const LANG_SOURCE_LABEL: Record<ReaderSnapshot['langSource'], string> = {
  dom: t('overlay_langSourcePageText'),
  script: t('overlay_langSourcePageScript'),
  cld: t('overlay_langSourceDetected'),
  fallback: t('overlay_langSourceAssumed'),
};

const STATE_DOT: Record<ReaderSnapshot['state'], string> = {
  idle: 'bg-slate-400',
  loading: 'bg-amber-400 animate-pulse',
  speaking: 'bg-emerald-400 animate-pulse',
  paused: 'bg-sky-400',
  error: 'bg-rose-500',
  'need-language-pack': 'bg-amber-400 animate-pulse',
};

export function Overlay({
  reader,
  initialSettings,
}: {
  reader: Reader;
  initialSettings: ReadXSettings;
}) {
  const [snap, setSnap] = useState<ReaderSnapshot>(() => reader.snapshot);
  const [settings, setSettings] = useState<ReadXSettings>(initialSettings);
  const [box, setBox] = useState<Box | null>(null);
  const lastBoxKey = useRef('');

  useEffect(() => {
    reader.onSnapshot = (next) => setSnap(next);
    return () => {
      reader.onSnapshot = null;
    };
  }, [reader]);

  /**
   * 高亮框跟随当前帖子的位置。
   *
   * 用 rAF 轮询而不是监听 scroll —— X 会频繁改动布局，scroll 事件覆盖不全。
   *
   * ⚠️ 但**只在有当前帖子时**才转这个循环。早先的写法是无条件常驻 rAF，
   * 意味着用户在任何一个 x.com 页面（哪怕从没点过播放）都会每 16ms 醒一次，
   * 浏览器永远进不了空闲状态 —— 长开的标签页上是实打实的耗电。
   */
  useEffect(() => {
    let raf = 0;

    const tick = () => {
      const el = reader.currentPost;
      const rect = el && el.isConnected ? el.getBoundingClientRect() : null;
      const key = rect
        ? `${Math.round(rect.top)}:${Math.round(rect.left)}:${Math.round(rect.width)}:${Math.round(rect.height)}`
        : '';
      if (key !== lastBoxKey.current) {
        lastBoxKey.current = key;
        setBox(rect ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : null);
      }
      raf = requestAnimationFrame(tick);
    };

    const start = () => {
      if (raf) return;
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      lastBoxKey.current = '';
      setBox(null);
    };

    // 朗读器用 onFocusPost 通知"当前在读哪一条"，据此起停
    reader.onFocusPost = (post) => (post ? start() : stop());
    if (reader.currentPost) start();

    return () => {
      stop();
      if (reader.onFocusPost) reader.onFocusPost = null;
    };
  }, [reader]);

  useEffect(
    () =>
      watchSettings((next) => {
        setSettings(next);
        reader.setSettings(next);
      }),
    [reader],
  );

  const update = (patch: Partial<ReadXSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    void patchSettings(patch);
  };

  // 用户一旦真的开始朗读，就认为引导已经达成目的了 —— 不必再让他手动关掉
  useEffect(() => {
    if (snap.state === 'speaking' && !settings.hasSeenIntro) {
      update({ hasSeenIntro: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap.state]);

  const showIntro = !settings.hasSeenIntro;

  const active = snap.state === 'speaking' || snap.state === 'paused';
  const progress =
    snap.sentenceCount > 0
      ? t('overlay_progress', [String(snap.sentenceIndex + 1), String(snap.sentenceCount)])
      : '';

  // 用户在控制条上点了 ✕，或者从 popup 里关掉了 —— 直接不渲染，
  // 页面上一点痕迹都不留。设置是持久化的，刷新也不会自己回来。
  if (!settings.overlayEnabled) return null;

  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden">
      {box && (
        <div
          className="absolute rounded-xl border-2 border-emerald-400/80 transition-[top,left,width,height] duration-200 ease-out"
          style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
        />
      )}

      <div className="pointer-events-auto absolute bottom-5 left-1/2 flex w-[min(680px,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2">
        {showIntro && <IntroCard onDismiss={() => update({ hasSeenIntro: true })} />}

        {/* 语音引擎降级告警：必须一直看得见，否则用户只会觉得"声音怎么变回去了" */}
        {snap.engineWarning && (
          <div className="rounded-2xl border border-amber-400/40 bg-amber-950/90 px-4 py-2.5 text-xs leading-relaxed text-amber-100 shadow-2xl backdrop-blur">
            <span className="font-semibold">⚠️ {t('overlay_speechEngine')}</span> {snap.engineWarning}
          </div>
        )}

        {/*
          被智能筛选跳过的条数 + 补读入口。
          **必须一直看得见** —— 一个会静默吞掉内容的功能没人敢开，所以这条
          比照语音引擎告警的待遇，不塞进设置区里。
        */}
        {snap.skippedCount > 0 && (
          <div className="flex items-center gap-3 rounded-2xl border border-sky-400/30 bg-sky-950/90 px-4 py-2 text-xs text-sky-100 shadow-2xl backdrop-blur">
            <span className="flex-1">
              {t('overlay_skippedCount', [String(snap.skippedCount)])}
            </span>
            <button
              type="button"
              onClick={() => void reader.replaySkipped()}
              className="shrink-0 rounded-md bg-sky-400/20 px-2 py-1 font-medium text-sky-100 transition hover:bg-sky-400/30"
            >
              {t('overlay_replaySkipped')}
            </button>
          </div>
        )}

        <div className="rounded-2xl border border-white/10 bg-slate-900/95 px-4 py-3 text-slate-100 shadow-2xl backdrop-blur">
          {/* 第一行：状态 + 控制按钮 */}
          <div className="flex items-center gap-3">
            <span className={`size-2.5 shrink-0 rounded-full ${STATE_DOT[snap.state]}`} />
            <span className="shrink-0 text-xs font-medium tabular-nums text-slate-300">
              {STATE_LABEL[snap.state]}
            </span>

            {snap.lang && (
              <span className="shrink-0 rounded-md bg-white/10 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-200">
                {snap.lang}
                <span className="ml-1 font-normal text-slate-400">
                  {LANG_SOURCE_LABEL[snap.langSource]}
                </span>
              </span>
            )}

            {/* 翻译状态：译过就标注原文语言；被要求翻译却没译成，给个显眼的警示 */}
            {snap.translatedFrom ? (
              <span
                className="shrink-0 rounded-md bg-sky-400/20 px-1.5 py-0.5 text-[11px] font-semibold text-sky-300"
                title={t('overlay_translatedTitle', [snap.translatedFrom])}
              >
                {t('overlay_translatedBadge', [snap.translatedFrom])}
              </span>
            ) : (
              wantsTranslation(settings.readingLang, snap.lang) && (
                <span
                  className="shrink-0 rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[11px] font-semibold text-amber-300"
                  title={t('overlay_notTranslatedTitle')}
                >
                  {t('overlay_notTranslatedBadge')}
                </span>
              )
            )}

            {/*
              当前实际在用的语音。
              用户要能一眼看出调用有没有跑偏 —— 设了 Qwen 却在用 Kokoro、
              或者悄悄降级回系统语音，不显示就完全看不出来。
            */}
            {snap.engineLabel && (
              <span
                title={snap.engineLabel}
                className={`max-w-[170px] shrink-0 truncate rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
                  settings.ttsEngine === 'cloud'
                    ? 'bg-emerald-400/15 text-emerald-300'
                    : 'bg-white/10 text-slate-400'
                }`}
              >
                {snap.engineLabel}
              </span>
            )}

            <div className="min-w-0 flex-1 truncate text-sm">
              {snap.author && <span className="font-semibold">{snap.author}</span>}
              {snap.author && progress && <span className="text-slate-500"> · </span>}
              {progress && <span className="text-slate-400 tabular-nums">{progress}</span>}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <IconButton
                title={t('overlay_prevButton', ['Alt+Shift+B'])}
                onClick={() => void reader.prev()}
              >
                ⏮
              </IconButton>
              <IconButton
                title={t('overlay_playPauseButton', ['Alt+Shift+P'])}
                primary
                onClick={() => void reader.toggle()}
              >
                {snap.state === 'speaking' ? '⏸' : '▶'}
              </IconButton>
              <IconButton
                title={t('overlay_nextButton', ['Alt+Shift+N'])}
                onClick={() => void reader.next()}
              >
                ⏭
              </IconButton>
              <IconButton title={t('overlay_stopButton')} onClick={() => reader.stop()}>
                ⏹
              </IconButton>
              <IconButton
                title={
                  settings.overlayCollapsed
                    ? t('overlay_expandButton')
                    : t('overlay_collapseButton')
                }
                onClick={() => update({ overlayCollapsed: !settings.overlayCollapsed })}
              >
                {settings.overlayCollapsed ? '⌃' : '⌄'}
              </IconButton>
              {/*
                ⚠️ 必须有一个"彻底关掉"的出口。只有折叠按钮的话，用户能做的
                最彻底的事就是把横条缩成一行 —— 它还是赖在每一个 x.com 页面上，
                不卸载扩展就永远去不掉。这个按钮是那条出路。
                选择会写进设置，刷新后依然生效；想恢复从 popup 里打开。
              */}
              <IconButton
                title={t('overlay_hideButton')}
                onClick={() => {
                  reader.stop();
                  update({ overlayEnabled: false });
                }}
              >
                ✕
              </IconButton>
            </div>
          </div>

          {/* 语言包下载：Chrome 要求必须由用户手势触发，所以只能做成显式按钮 */}
          {snap.pendingPack && (
            <div className="mt-2.5 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2.5">
              <div className="flex items-center gap-2">
                <span className="text-xs text-amber-200">
                  {snap.state === 'loading'
                    ? t('overlay_packDownloading', [snap.pendingPack.from, snap.pendingPack.to])
                    : t('overlay_packNeeded', [snap.pendingPack.from, snap.pendingPack.to])}
                </span>
                <button
                  type="button"
                  disabled={snap.state === 'loading'}
                  onClick={() => void reader.prepareLanguagePack()}
                  className="ml-auto shrink-0 cursor-pointer rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-semibold text-amber-950 transition-colors hover:bg-amber-300 disabled:cursor-not-allowed disabled:bg-slate-600 disabled:text-slate-400"
                >
                  {snap.state === 'loading' ? t('overlay_packDownloadingButton') : t('overlay_packDownloadButton')}
                </button>
              </div>
              {snap.packProgress !== null && (
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-black/40">
                  <div
                    className="h-full bg-amber-400 transition-[width] duration-200"
                    style={{ width: `${Math.round(snap.packProgress * 100)}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {/* 第二行：当前句子 */}
          {!settings.overlayCollapsed && (
            <>
              {(snap.sentence || snap.message) && (
                <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-300">
                  {snap.sentence || snap.message}
                </p>
              )}

              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-white/10 pt-2.5 text-[11px] text-slate-400">
                <label className="flex items-center gap-1.5">
                  {t('overlay_readingLanguage')}
                  <select
                    value={settings.readingLang}
                    onChange={(event) => update({ readingLang: event.target.value })}
                    className="cursor-pointer rounded border border-white/15 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-200"
                  >
                    <option value="auto">{t('overlay_followPostLanguage')}</option>
                    {LANGUAGE_CHOICES.map((code) => (
                      <option key={code} value={code}>
                        {languageLabel(code)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex items-center gap-2">
                  {t('overlay_speed')}
                  <input
                    type="range"
                    min={0.5}
                    max={2}
                    step={0.05}
                    value={settings.rate}
                    onChange={(e) => update({ rate: Number(e.target.value) })}
                    className="h-1 w-24 cursor-pointer accent-emerald-400"
                  />
                  <span className="tabular-nums text-slate-300">{settings.rate.toFixed(2)}x</span>
                </label>

                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={settings.autoAdvance}
                    onChange={(e) => update({ autoAdvance: e.target.checked })}
                    className="size-3.5 cursor-pointer accent-emerald-400"
                  />
                  {t('overlay_autoScroll')}
                </label>

                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={settings.readAuthor}
                    onChange={(e) => update({ readAuthor: e.target.checked })}
                    className="size-3.5 cursor-pointer accent-emerald-400"
                  />
                  {t('overlay_readAuthor')}
                </label>

                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={settings.skipAds}
                    onChange={(e) => update({ skipAds: e.target.checked })}
                    className="size-3.5 cursor-pointer accent-emerald-400"
                  />
                  {t('overlay_skipAds')}
                </label>

                {settings.smartFilter.enabled && (
                  <label className="flex items-center gap-1.5">
                    {t('overlay_filterMode')}
                    <select
                      value={settings.smartFilter.mode}
                      onChange={(e) =>
                        update({
                          smartFilter: {
                            ...settings.smartFilter,
                            mode: e.target.value as FilterMode,
                          },
                        })
                      }
                      className="cursor-pointer rounded border border-white/15 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-200"
                    >
                      <option value="strict">{t('filterMode_strict')}</option>
                      <option value="balanced">{t('filterMode_balanced')}</option>
                      <option value="loose">{t('filterMode_loose')}</option>
                    </select>
                  </label>
                )}

                {/*
                  跳过短帖。和上面「跳过推广帖」是同一类偏好，所以放在一起。
                  用固定档位而不是输入框 —— 这个值只能凭手感调。
                */}
                <label className="flex items-center gap-1.5">
                  {t('overlay_skipShort')}
                  <select
                    value={settings.minPostChars}
                    onChange={(e) => update({ minPostChars: Number(e.target.value) })}
                    className="cursor-pointer rounded border border-white/15 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-200"
                  >
                    {MIN_POST_CHARS_CHOICES.map((n) => (
                      <option key={n} value={n}>
                        {n === 0 ? t('common_off') : t('common_underChars', [String(n)])}
                      </option>
                    ))}
                  </select>
                </label>

                {active && (
                  <span className="ml-auto tabular-nums text-slate-500">
                    {snap.charIndex}/{snap.sentence.length}
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function IconButton({
  children,
  title,
  onClick,
  primary,
}: {
  children: React.ReactNode;
  title: string;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={[
        'grid size-7 cursor-pointer place-items-center rounded-lg text-xs transition-colors',
        primary
          ? 'bg-emerald-500 text-slate-900 hover:bg-emerald-400'
          : 'bg-white/10 text-slate-200 hover:bg-white/20',
      ].join(' ')}
    >
      {children}
    </button>
  );
}

/**
 * 首次使用引导。
 *
 * 不做独立的欢迎页 —— 用户装上扩展之后本来就会去 x.com，
 * 在真正需要它的地方出现一次最自然。点 ▶ 或点「知道了」都会永久关闭。
 */
function IntroCard({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div className="rounded-2xl border border-emerald-400/30 bg-slate-900/95 px-4 py-3 text-slate-100 shadow-2xl backdrop-blur">
      <div className="flex items-start gap-3">
        <span className="text-base leading-none">👋</span>
        <div className="min-w-0 flex-1 text-xs leading-relaxed text-slate-300">
          <p className="font-semibold text-slate-100">{t('overlay_introTitle')}</p>
          <p className="mt-1">
            {t('overlay_introBodyStart')}{' '}
            <span className="font-semibold text-emerald-400">▶</span>{' '}
            {t('overlay_introBodyEnd')}
          </p>
          <p className="mt-1">{t('overlay_introShortcuts', ['Alt+Shift+P', 'Alt+Shift+N'])}</p>
          <p className="mt-1">{t('overlay_introTranslate')}</p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 cursor-pointer rounded-lg bg-white/10 px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:bg-white/20"
        >
          {t('overlay_introDismiss')}
        </button>
      </div>
    </div>
  );
}
