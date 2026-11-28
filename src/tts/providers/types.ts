import { t } from '@/i18n';

/**
 * 云语音服务商的接入规范。
 *
 * 设计目标：**新增一个服务商 = 新增一个文件 + 在 registry 里注册一行**，
 * 不需要动 settings、background、UI 或权限逻辑。
 *
 * 所以服务商要自己声明：需要哪些凭据（UI 按声明渲染输入框）、
 * 需要哪些域名权限（按声明申请）、有哪些音色、怎么发请求。
 */

/** 句级时间戳，有的话可以用来做朗读高亮 */
export interface SubtitleSentence {
  start_time: number;
  end_time: number;
  text: string;
}

/** UI 上要渲染的一个凭据输入框 */
export interface CredentialField {
  key: string;
  label: string;
  placeholder?: string;
  /** 密钥类字段：输入框打码显示 */
  secret?: boolean;
  /** 输入框下方的说明 */
  help?: string;
}

export interface ProviderVoice {
  id: string;
  name: string;
  /**
   * BCP-47 主语言。
   * 留空表示**语言无关** —— 有些服务商的音色什么语言都能读（OpenAI），
   * 有些则是一个音色只会一门语言（豆包），这个区别会影响选音色的逻辑。
   */
  lang?: string;
  note?: string;
}

export interface SynthesizeRequest {
  text: string;
  voice: string;
  credentials: Record<string, string>;
  signal?: AbortSignal;
}

export interface SynthesizeResult {
  /** 统一成 base64 —— 便于跨消息传递，二进制响应在服务商实现里就地转换 */
  audio: string;
  mimeType: string;
  /** 秒；拿不到就省略 */
  duration?: number;
  sentences?: SubtitleSentence[];
}

export class CloudTtsError extends Error {
  readonly code?: number | string;
  /** 用户能直接照做的提示 */
  readonly hint?: string;

  constructor(message: string, options: { code?: number | string; hint?: string } = {}) {
    super(message);
    this.name = 'CloudTtsError';
    this.code = options.code;
    this.hint = options.hint;
  }
}

export interface CloudTtsSpec {
  id: string;
  name: string;
  /** 一句话介绍，选择服务商时显示 */
  summary: string;
  /** 需要申请的域名权限；启用时由 UI 发起申请 */
  origins: string[];
  /** 凭据字段，UI 按这个渲染 */
  credentials: CredentialField[];
  /** 音色选择器要展示哪些语言 */
  pickerLangs: Array<{ code: string; label: string }>;
  voices: ProviderVoice[];
  /** 语言 -> 默认音色 */
  defaultVoiceByLang: Record<string, string>;
  /** 语言无关服务商的兜底音色 */
  fallbackVoice?: string;
  /** 单次请求的文本上限（接口约束） */
  maxChars: number;
  /**
   * 单次请求的**延迟预算**（字符数），通常远小于 maxChars。
   *
   * 这两个不是一回事：maxChars 是接口"最多能吃多少"，而合成耗时随输出音频
   * 长度增长，按 maxChars 分块会得到几分钟的音频、几十秒的合成，直接超时。
   * 这里按"几秒能合成完"来定，块与块之间靠预取接上。
   * 不填则不分块（适合合成很快的服务商）。
   */
  chunkChars?: number;
  /**
   * 同时在飞的合成请求上限。
   *
   * 这个值必须尊重服务商的**并发配额** —— 豆包超了会直接返回
   * `quota exceeded for types: concurrency`，整句读数就断了。
   * 因为合成是和播放重叠进行的，串行（1）几乎不会影响听感，
   * 却能彻底避免撞配额。拿不准就填小。
   */
  maxConcurrency?: number;
  /**
   * 这家服务商专用的隐私提示，会**覆盖**通用的那句。
   *
   * 通用文案说的是「文本会离开你的设备」—— 这对**本地服务是事实错误**：
   * 服务就跑在用户自己机器上，文本哪儿也没去。说错了比不说更伤信任，
   * 所以本地服务必须覆盖它。
   */
  privacyNote?: string;
  /**
   * 是否需要用户填凭据才能用。**默认 true**。
   *
   * 只有本地服务是 false —— 地址有默认值、也不需要密钥，选上就能直接出声。
   * 这个字段存在的意义是让注册表的契约测试能区分两种服务商，
   * 而不是把所有服务商都硬套成"必须先填点什么"。
   */
  needsCredentials?: boolean;
  /** 凭据填全了吗 */
  isConfigured(credentials: Record<string, string>): boolean;
  /** 真正发请求 —— 只在 background 里调用 */
  synthesize(request: SynthesizeRequest): Promise<SynthesizeResult>;
}

/**
 * 选音色的统一逻辑：
 *   用户为该语言手动绑定 → 服务商为该语言指定的默认 → 服务商的兜底音色
 */
export function resolveVoice(
  spec: CloudTtsSpec,
  lang: string,
  bound: Record<string, string> = {},
): string | undefined {
  const normalized = (lang || '').toLowerCase();
  const base = normalized.split('-')[0] ?? '';

  const fromBinding = bound[normalized] ?? (base ? bound[base] : undefined);
  if (fromBinding) return fromBinding;

  const fromSpec = spec.defaultVoiceByLang[normalized] ?? (base ? spec.defaultVoiceByLang[base] : undefined);
  if (fromSpec) return fromSpec;

  return spec.fallbackVoice;
}

/**
 * 读音频响应体。
 *
 * ⚠️ **`fetch` 成功不代表能拿到完整的响应体。** 连接中途断掉时，
 * `response.arrayBuffer()` 会抛 `TypeError: Failed to fetch`。
 *
 * 这原本是各家 provider 里**唯一没被 try 包住**的网络操作，于是异常一路漏出去：
 * provider 的 catch 抓不到 → background 的 `instanceof CloudTtsError` 也不匹配
 * → 被 `throw error` 原样抛出 → 用户看到控制条上一句光秃秃的
 * 「语音引擎 Failed to fetch」，既不知道是谁的问题，也不知道该做什么。
 */
export async function readAudioBody(
  response: Response,
  serviceName: string,
): Promise<ArrayBuffer> {
  try {
    return await response.arrayBuffer();
  } catch {
    throw new CloudTtsError(t('provider_common_errBodyTruncated', serviceName), {
      hint: t('provider_common_errBodyTruncatedHint'),
    });
  }
}

/**
 * 把常见 HTTP 失败翻译成"下一步该干什么"。
 *
 * `errorCode` 是服务商响应体里的 `error.code`（或 `error.type`）。
 * 有的失败光看状态码判断不了 —— 见下面 429 那段。
 */
export function describeHttpFailure(
  status: number,
  serviceName: string,
  errorCode?: string | null,
): string | undefined {
  // ⚠️ OpenAI（以及照抄它错误格式的一票服务商）用**同一个 429** 表示两种
  // 完全相反的情况：
  //   rate_limit_exceeded —— 请求太频繁，等一下会好
  //   insufficient_quota  —— 余额/额度用完了，**再等也不会好**
  // 一律提示"请求太频繁"的话，余额用完的人会一直重试，永远好不了。
  // 所以先看 body 里的 code，再回落状态码。
  if (errorCode === 'insufficient_quota' || errorCode === 'billing_hard_limit_reached') {
    return t('provider_common_errQuotaExhausted', serviceName);
  }
  if (status === 401 || status === 403) return t('provider_common_errAuth', serviceName);
  if (status === 404) return t('provider_common_errNotFound');
  if (status === 429) return t('provider_common_errRateLimited');
  if (status >= 500) return t('provider_common_errServer', serviceName);
  return undefined;
}

/**
 * 读出错误响应里的可读信息。
 *
 * **不同服务的错误形状不一样**，这是实测出来的：
 *   - OpenAI 系：`{ error: { message, type, code } }`
 *   - FastAPI 系（Kokoro-FastAPI、openedai-speech）：
 *     `{ detail: { error, message } }` 或 `{ detail: "..." }`
 *
 * 只认第一种的话，Kokoro 那条最有用的报错
 * （`Voice 'x' not found. Available voices: ...`）会被整个吞掉，
 * 用户只看到一句干巴巴的 "returned an error" —— 而那句话对解决问题毫无帮助。
 */
export async function readTtsErrorBody(response: Response): Promise<{ message?: string; code?: string }> {
  const body = (await response.json().catch(() => ({}))) as {
    error?: { message?: string; code?: string; type?: string } | string;
    detail?: { message?: string; code?: string; type?: string; error?: string } | string;
    message?: string;
  };

  const candidates = [body.error, body.detail];
  let message: string | undefined;
  let code: string | undefined;

  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      message ??= candidate;
      continue;
    }
    if (!candidate || typeof candidate !== 'object') continue;
    message ??= candidate.message;
    code ??= candidate.code ?? candidate.type;
    // FastAPI 的 `detail.error` 是个错误分类字符串（validation_error 之类）
    if (!code && 'error' in candidate && typeof candidate.error === 'string') {
      code = candidate.error;
    }
  }

  return { message: message ?? body.message, code: code ?? undefined };
}
