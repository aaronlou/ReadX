import { browser, defineBackground } from '#imports';
import { getProviderCredentials } from '@/credentials';
import { t } from '@/i18n';
import type { CldResult } from '@/lang/cld';
import { getSettings, type ReadXSettings } from '@/settings';
import { judgeWithDeepSeek } from '@/llm/deepseek';
import { shortenModel } from '@/tts/modelLabel';
import {
  LOCAL_COOLDOWN_MS,
  buildProviderChain,
  shouldMarkLocalDown,
  voiceForCandidate,
} from '@/tts/fallback';
import { CloudTtsError, findCloudProvider } from '@/tts/providers';
import type { CloudTtsSpec } from '@/tts/providers';
import type {
  CloudTtsSynthesizeResponse,
  LlmJudgeResponse,
  TtsStatusResponse,
  ProbePageContextsResponse,
  ReaderCommand,
  RuntimeMessage,
  TabProbeResult,
} from '@/types';

/** 快捷键 → 朗读指令 */
const COMMAND_MAP: Record<string, ReaderCommand> = {
  'toggle-reading': 'toggle',
  'next-post': 'next',
  'prev-post': 'prev',
};

export default defineBackground(() => {
  // ---------------------------------------------------------- 快捷键
  browser.commands.onCommand.addListener(async (command) => {
    const mapped = COMMAND_MAP[command];
    if (!mapped) return;

    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;

    try {
      await browser.tabs.sendMessage(tab.id, {
        type: 'readx:command',
        command: mapped,
      } satisfies RuntimeMessage);
    } catch {
      // 当前标签页没有注入内容脚本（不是 x.com），静默忽略
    }
  });

  // ---------------------------------------------------------- 语种识别兜底
  // 部分 Chrome 版本里 content script 拿不到 chrome.i18n.detectLanguage，
  // 这里在扩展上下文里再试一次。
  browser.runtime.onMessage.addListener(
    (message: RuntimeMessage, _sender, sendResponse: (response: unknown) => void) => {
      if (message?.type === 'readx:detect-language') {
        detectLanguageInExtension(message.text)
          .then(sendResponse)
          .catch(() => sendResponse(null));
        return true; // 告诉 Chrome 我们会异步调用 sendResponse
      }

      if (message?.type === 'readx:probe-all-tabs') {
        probeAllTabs()
          .then(sendResponse)
          .catch(() => sendResponse([]));
        return true;
      }

      // ---------------------------------------------------------- 语音状态
      // 控制条要显示"当前实际用的是哪家/哪个模型"。
      // **只回模型名这一个非敏感字段** —— Key 绝不离开扩展上下文。
      if (message?.type === 'readx:tts-status') {
        handleTtsStatus()
          .then(sendResponse)
          .catch(() => sendResponse({ ok: false, label: '', engine: 'system' }));
        return true;
      }

      // ---------------------------------------------------------- LLM 判定
      // 和云语音同理：内容脚本受页面 CORS 约束，请求只能在扩展上下文里发。
      // 凭据也只在扩展上下文里读取。
      if (message?.type === 'readx:llm-judge') {
        handleLlmJudge(message)
          .then(sendResponse)
          .catch(() => sendResponse({ ok: false, error: t('bg_llmFailed') }));
        return true;
      }

      // ---------------------------------------------------------- 云语音合成
      // 只能在这里发请求：内容脚本受页面 CORS 约束，service worker 不受。
      // 凭据也只在扩展上下文里读取，不会进入页面的任何 JS realm。
      //
      // 这里刻意只按 providerId 查注册表 —— 加服务商不用改这个文件。
      if (message?.type === 'readx:cloud-tts-synthesize') {
        handleCloudTts(message)
          .then(sendResponse)
          .catch((error: unknown) =>
            sendResponse({
              ok: false,
              error: error instanceof Error ? error.message : t('bg_synthesizeFailed'),
            } satisfies CloudTtsSynthesizeResponse),
          );
        return true;
      }

      return undefined;
    },
  );
});

/**
 * 让 LLM 判一条帖子。
 *
 * 判定失败一律返回 `ok: false`，由内容脚本按 3 分（读全文）兜底 ——
 * **判不出来最多多读一条，静默跳过才是真正的问题。**
 */
async function handleLlmJudge(
  message: Extract<RuntimeMessage, { type: 'readx:llm-judge' }>,
): Promise<LlmJudgeResponse> {
  const settings = await getSettings();
  if (!settings.smartFilter.enabled) {
    return { ok: false, error: t('bg_llmDisabled') };
  }

  // DeepSeek 的 chat 和 TTS 用同一个 Key —— 用户不用再申请第二家的东西
  const credentials = await getProviderCredentials(settings.smartFilter.llmProvider || 'deepseek');
  if (!credentials.apiKey) {
    return { ok: false, error: t('bg_llmNotConfigured') };
  }

  const judgement = await judgeWithDeepSeek(message.packet, {
    apiKey: credentials.apiKey,
    model: settings.smartFilter.llmModel,
    baseUrl: settings.smartFilter.llmBaseUrl,
  });

  // degraded 说明这次判定是兜底出来的（网络失败 / 解析失败），
  // 内容脚本会照常按 3 分读，但面板上要能看出原因
  return { ok: true, judgement };
}

/**
 * 当前实际在用哪个语音。
 *
 * **只读 `credentials.model` 这一个非敏感字段** —— API Key 绝不带出扩展上下文。
 */
async function handleTtsStatus(): Promise<TtsStatusResponse> {
  const settings = await getSettings();
  if (settings.ttsEngine !== 'cloud') {
    return { ok: true, engine: 'system', label: t('tts_systemVoice') };
  }

  const spec = findCloudProvider(settings.cloudProvider);
  if (!spec) return { ok: true, engine: 'system', label: t('tts_systemVoice') };

  const credentials = await getProviderCredentials(spec.id);
  const model = shortenModel(credentials.model ?? '');
  return {
    ok: true,
    engine: 'cloud',
    // 模型名是「区分 1.7B-bf16 和 0.6B-4bit」的关键，不显示等于没显示
    label: model ? `${spec.name} · ${model}` : spec.name,
  };
}

/** 本地服务冷却到什么时候；0 表示没在冷却。纯逻辑在 `@/tts/fallback`。 */
let localDownUntil = 0;

async function handleCloudTts(
  message: Extract<RuntimeMessage, { type: 'readx:cloud-tts-synthesize' }>,
): Promise<CloudTtsSynthesizeResponse> {
  const spec = findCloudProvider(message.providerId);
  if (!spec) {
    return { ok: false, error: t('bg_unknownProvider', [message.providerId]) };
  }

  const settings = await getSettings();
  const chain = buildProviderChain({
    primary: spec,
    preferLocal: settings.preferLocal,
    localDownAt: localDownUntil,
    now: Date.now(),
    find: findCloudProvider,
  });

  let last: CloudTtsSynthesizeResponse | null = null;
  for (const candidate of chain) {
    const result = await synthesizeWith(candidate, message, settings);
    // synthesizeWith 已经把**实际**干活的这家报上来了 —— 徽标显示
    // "配置的服务商"会误导人：开了「本地优先」时，选豆包可能实际走本地。
    if (result.ok) return result;

    last = result;
    // 只有"根本没连上"才算本地不可用。HTTP 4xx/5xx 说明服务在，
    // 只是这次请求有问题（音色名写错之类），不该因此冷落它一分钟。
    if (shouldMarkLocalDown(candidate.id, result.code)) {
      localDownUntil = Date.now() + LOCAL_COOLDOWN_MS;
      console.warn('[ReadX] 本地语音服务不可用，接下来一分钟直接走备选服务商');
    }
  }

  return last ?? { ok: false, error: t('bg_synthesizeFailed') };
}

async function synthesizeWith(
  spec: CloudTtsSpec,
  message: Extract<RuntimeMessage, { type: 'readx:cloud-tts-synthesize' }>,
  settings: ReadXSettings,
): Promise<CloudTtsSynthesizeResponse & { code?: number | string }> {

  if (message.text.length > spec.maxChars) {
    return {
      ok: false,
      error: t('bg_textTooLong', [spec.name, String(spec.maxChars)]),
      hint: t('bg_textTooLongHint'),
    };
  }

  const credentials = await getProviderCredentials(spec.id);
  if (!spec.isConfigured(credentials)) {
    return {
      ok: false,
      error: t('bg_notConfigured', [spec.name]),
      hint: t('bg_notConfiguredHint'),
    };
  }

  try {
    const result = await spec.synthesize({
      text: message.text,
      voice: voiceForCandidate(spec, message, settings) ?? message.voice,
      credentials,
    });
    // 用**实际**这家 + 它的模型名拼标签。只读 model 这一个非敏感字段，
    // Key 不出扩展上下文。
    const model = shortenModel(credentials.model ?? '');
    return {
      ok: true,
      ...result,
      providerId: spec.id,
      providerLabel: model ? `${spec.name} · ${model}` : spec.name,
    };
  } catch (error) {
    if (error instanceof CloudTtsError) {
      console.warn('[ReadX] 语音合成失败', spec.id, error.message);
      return { ok: false, error: error.message, hint: error.hint, code: error.code };
    }

    // ⚠️ **绝不能 `throw error`。**
    //
    // 这里是在 `runtime.onMessage` 的监听器里，抛出去会让消息通道以 reject 结束，
    // 内容脚本收到的只是一个被剥掉所有字段的 Error —— 它的 message 就是原始那句
    // （典型的是 `TypeError: Failed to fetch`）。结果是用户看到光秃秃一句
    // 「语音引擎 Failed to fetch」，没有服务商名字、没有下一步建议。
    //
    // 包成 CloudTtsError 的形状返回，至少能说清是谁、以及这是 ReadX 的问题。
    console.error('[ReadX] 语音合成抛出预料之外的错误', spec.id, error);
    return {
      ok: false,
      error: t('bg_synthUnexpectedError', [spec.name, String((error as Error)?.message ?? error)]),
      hint: t('bg_synthUnexpectedErrorHint'),
    };
  }
}

/**
 * 逐一试探所有标签页，把装了内容脚本的那些的探测报告收上来。
 *
 * 这里刻意不用 `tabs.query({url})` —— 那需要 `tabs` 权限，
 * 而为了一个诊断功能去扩大权限不值得。直接 sendMessage，发不到就跳过。
 */
async function probeAllTabs(): Promise<TabProbeResult[]> {
  const tabs = await browser.tabs.query({});
  const results: TabProbeResult[] = [];

  await Promise.all(
    tabs.map(async (tab) => {
      if (tab.id === undefined) return;
      try {
        const response = (await browser.tabs.sendMessage(tab.id, {
          type: 'readx:probe-page-contexts',
        } satisfies RuntimeMessage)) as ProbePageContextsResponse | undefined;

        if (response?.isolated) {
          results.push({ tabId: tab.id, isolated: response.isolated });
        }
      } catch {
        // 这个标签页没有内容脚本（不是 x.com / mock 页面），跳过
      }
    }),
  );

  return results.sort((a, b) => a.tabId - b.tabId);
}

function detectLanguageInExtension(text: string): Promise<CldResult | null> {
  const i18n = (globalThis as { chrome?: { i18n?: { detectLanguage?: unknown } } }).chrome?.i18n;
  if (!i18n || typeof i18n.detectLanguage !== 'function') return Promise.resolve(null);

  return new Promise((resolve) => {
    let settled = false;
    const done = (result: unknown) => {
      if (settled) return;
      settled = true;
      resolve((result as CldResult | null) ?? null);
    };
    setTimeout(() => done(null), 2000);

    try {
      const maybe = (
        i18n.detectLanguage as (d: { text: string }, cb: (r: unknown) => void) => unknown
      )({ text }, done);
      if (maybe && typeof (maybe as Promise<unknown>).then === 'function') {
        (maybe as Promise<unknown>).then(done, () => done(null));
      }
    } catch {
      done(null);
    }
  });
}
