import { t } from '@/i18n';
import { PROVIDER_ORIGINS } from './origins';
import {
  CloudTtsError,
  describeHttpFailure,
  readAudioBody,
  readTtsErrorBody,
  type CloudTtsSpec,
  type ProviderVoice,
  type SynthesizeRequest,
  type SynthesizeResult,
} from './types';

/**
 * DeepSeek 语音合成。
 *
 * 文档：https://api-docs.deepseek.com/zh-cn/guides/tts
 *
 * 对 ReadX 来说它有两个天然契合的点：
 *
 *   1. **语种自动识别，没有语种参数。** ReadX 本来就是按帖子自己的语言读，
 *      正需要这个行为 —— 不用像豆包那样给每个语种挑音色。
 *   2. **音色语言无关。** 只有 stella / tide 两个，什么语言都能读，
 *      和 OpenAI 那套模型一样，选音色的逻辑简单得多。
 *
 * 代价是音频只有 wav（没有 mp3），同样时长下体积是 mp3 的好几倍，
 * 所以分块要比别家小一些 —— 见下面的 `chunkChars`。
 */

const ENDPOINT = 'https://api.deepseek.com/v1/tools/tts';
const ORIGIN = PROVIDER_ORIGINS.deepseek;

const VOICES: ProviderVoice[] = [
  { id: 'stella', name: 'Stella', note: t('provider_deepseek_voiceNoteFemale') },
  { id: 'tide', name: 'Tide', note: t('provider_deepseek_voiceNoteMale') },
];

export const deepseekSpec: CloudTtsSpec = {
  id: 'deepseek',
  name: t('provider_deepseek_name'),
  summary: t('provider_deepseek_summary'),
  origins: [ORIGIN],
  credentials: [
    {
      key: 'apiKey',
      label: t('provider_deepseek_credApiKeyLabel'),
      secret: true,
      placeholder: 'sk-...',
      help: t('provider_deepseek_credApiKeyHelp'),
    },
  ],
  pickerLangs: [
    { code: 'zh', label: t('provider_deepseek_langZh') },
    { code: 'en', label: t('provider_deepseek_langEn') },
    { code: 'ja', label: t('provider_deepseek_langJa') },
  ],
  voices: VOICES,
  // 音色语言无关，不给每种语言指定默认值，统一用 fallback
  defaultVoiceByLang: {},
  fallbackVoice: 'stella',
  /**
   * 接口限制是 10,000 个**计费**字符，而**汉字算 2 个**。
   * 也就是说纯中文最多 5,000 字。这里留足余量取 4000。
   */
  maxChars: 4000,
  /**
   * 分块要小。
   *
   * 这个接口只返回 `wav` 或裸 `pcm`，没有 mp3 —— 24kHz/16bit/单声道
   * 是 48 KB/s，20 秒音频就有 1 MB。而音频是以 base64 跨 background →
   * content 传的，块太大既占内存又拖慢消息传递。
   *
   * 100 字约合 20~25 秒音频，体积和延迟都还能接受。
   */
  chunkChars: 100,
  /**
   * 官方限速是「每账号最多 50 个并发请求」，比豆包宽松得多。
   * 但我们只需要"正在播放 + 预取 1 条"，开太大没有收益。
   */
  maxConcurrency: 2,
  isConfigured: (c) => Boolean(c.apiKey),
  synthesize: synthesizeDeepseek,
};

async function synthesizeDeepseek(request: SynthesizeRequest): Promise<SynthesizeResult> {
  const text = request.text.trim();
  if (!text) throw new CloudTtsError(t('provider_common_errEmptyText'));

  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${request.credentials.apiKey ?? ''}`,
      },
      body: JSON.stringify({
        text,
        voice_id: request.voice || 'stella',
        // 只要 wav —— 接口没有 mp3。pcm 省掉 44 字节文件头，但浏览器
        // 不能直接播裸 PCM，还得自己拼 WAV 头，不值得。
        format: 'wav',
        // 帖子正文不是 markdown，但有人会写 **加粗** 这类记号。
        // 让服务端滤掉，免得念出"星号星号"。
        filter_markdown: true,
      }),
      signal: request.signal ?? AbortSignal.timeout(60_000),
    });
  } catch (error) {
    throw new CloudTtsError(t('provider_deepseek_errRequestFailed', (error as Error).message), {
      hint: t('provider_common_errNetworkHint', ['api.deepseek.com']),
    });
  }

  if (!response.ok) {
    const error = await readTtsErrorBody(response);
    throw new CloudTtsError(
      error.message || t('provider_deepseek_errSynthesizeFailed', String(response.status)),
      {
        code: response.status,
        hint: deepseekHint(response.status, error.message, error.code),
      },
    );
  }

  const buffer = await readAudioBody(response, t('provider_deepseek_name'));
  if (buffer.byteLength === 0) {
    throw new CloudTtsError(t('provider_deepseek_errEmptyAudio'));
  }

  return {
    audio: arrayBufferToBase64(buffer),
    mimeType: response.headers.get('Content-Type') || 'audio/wav',
  };
}

function deepseekHint(status: number, message?: string, code?: string | null): string | undefined {
  // 400 在这个接口上通常是内容审核没过（官方文档：`Content Exists Risk`），
  // 或者文本为空。这两种都不该提示"稍后重试" —— 重试也不会过。
  if (status === 400) {
    if (/content\s*exists\s*risk|content.?filter|risk/i.test(message ?? '') || code === 'content_filter') {
      return t('provider_deepseek_errContentRisk');
    }
    return t('provider_deepseek_errBadRequest');
  }
  // 504 是合成超时 —— 对长文本来说通常是分块太大，值得单独说
  if (status === 504) return t('provider_deepseek_errTimeout');
  return describeHttpFailure(status, t('provider_deepseek_name'), code);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  // 分块拼接，避免超长文本时 String.fromCharCode 的参数数量爆掉
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}
