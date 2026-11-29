import { storage } from '#imports';
import { DEFAULT_CLOUD_PROVIDER } from './tts/providers';

/**
 * 朗读引擎。
 *
 * - `system`：浏览器 / 系统自带的 Web Speech，零配置、离线，但音色偏机械
 * - `cloud`：云语音服务商（豆包 / OpenAI / …），音色自然得多，
 *   需要自备凭据且要联网。具体用哪家由 `cloudProvider` 决定。
 */
export type TtsEngine = 'system' | 'cloud';

/** 智能筛选的档位：决定"什么分该跳过、什么分该读全文" */
export type FilterMode = 'strict' | 'balanced' | 'loose';

export interface SmartFilterSettings {
  enabled: boolean;
  mode: FilterMode;
  /** 用户自己的关注点，原样拼进 prompt */
  interests: string;
  /** 用哪家的 LLM 判定 */
  llmProvider: string;
  /** 模型名 */
  llmModel: string;
  /** 接口地址（不含 /chat/completions）—— 自建或代理时改这里 */
  llmBaseUrl: string;
}

export interface ReadXSettings {
  /** 语速，0.5 ~ 2（系统引擎用） */
  rate: number;
  /** 音调，0 ~ 2 */
  pitch: number;
  /** 音量，0 ~ 1 */
  volume: number;
  /** 阅读锚线：帖子顶部对齐到视口高度的百分比（0.1 ~ 0.6） */
  anchorRatio: number;
  /** 读完一条自动滚到下一条 */
  autoAdvance: boolean;
  /** 朗读前先念一遍作者名 */
  readAuthor: boolean;
  /** 跳过推广帖 */
  skipAds: boolean;
  /** 跳过纯图片 / 视频，没有文字的帖子 */
  skipMediaOnly: boolean;
  /**
   * 跳过内容短于这个字数的帖子。0 = 不跳过。
   *
   * 时间线上有大量「🔥」「同意」「+1」这类没什么可读的短帖，
   * 一路念下去很消耗耐心。这里按**可读内容**的字数判断 ——
   * 链接、@提及、空白都不算（见 `readableLength`）。
   *
   * 注意这个阈值和语言有关：20 个汉字已经是一句话，20 个英文字母
   * 才半句。所以它是个"凭手感调"的偏好，不给单一推荐值。
   */
  minPostChars: number;
  /** 系统引擎手动绑定的音色：lang -> voiceURI */
  voiceOverrides: Record<string, string>;
  /**
   * 朗读使用的语言。
   *
   * - `'auto'`：各读各的 —— 帖子是什么语言就用对应音色读原文（默认）
   * - 其它值（BCP-47 或 API 代码，如 `zh` / `ja`）：统一翻译成该语言再朗读。
   *   与帖子的语言相同时不翻译，直接读原文。
   */
  readingLang: string;
  /** 是否已经看过首次使用引导（看过之后不再显示） */
  hasSeenIntro: boolean;

  /**
   * 智能筛选：先让 LLM 判一条帖子值不值得读，再决定跳过 / 只念要点 / 读全文。
   *
   * **默认关闭。** 打开之后，**每一条经过的帖子**文本都会发给 LLM ——
   * 不只是你要听的那条。这是比云端语音更大的让步，必须由用户主动选择。
   */
  smartFilter: SmartFilterSettings;

  /**
   * 云语音时是否**优先用本地服务**，不可用再回落到选定的服务商。
   *
   * 本地服务（自己跑的 Kokoro 之类）免费、不限量、音频不出机器 ——
   * 只要它在跑就没理由用收费接口。本地没起来时连接会被立刻拒绝，
   * 回落几乎无感。
   */
  preferLocal: boolean;

  /**
   * 是否在 x.com 上显示朗读控制条。
   *
   * 装了扩展就无条件往每个页面塞一条关不掉的横条，是很讨嫌的做法 ——
   * 用户得能在**不卸载扩展**的前提下让它消失，而且这个选择必须持久化，
   * 否则刷新一下就又回来了。关掉之后可以从 popup 再打开。
   */
  overlayEnabled: boolean;

  /**
   * 控制条是否折叠成一行。
   *
   * 也要持久化：折叠按钮原本是组件内的 `useState`，刷新即复位 ——
   * 用户按了等于没按。
   */
  overlayCollapsed: boolean;

  // ---------------------------------------------------------------- 朗读引擎
  /** 用哪个引擎朗读 */
  ttsEngine: TtsEngine;
  /**
   * 选中的云语音服务商 id。
   * 可选项来自 `src/tts/providers` 的注册表 —— 加服务商不需要动这里。
   */
  cloudProvider: string;
  /**
   * 各服务商的音色绑定：providerId -> { lang: voiceId }。
   * 留空则该语言用服务商 spec 里声明的默认音色。
   *
   * 注意这里**没有**凭据 —— API Key 存在 storage.local（见 src/credentials.ts），
   * 因为这个设置对象是走 sync 的。
   */
  cloudVoices: Record<string, Record<string, string>>;
}

/**
 * 「跳过短帖」的可选阈值（字数）。0 = 不限。
 *
 * 用固定档位而不是自由输入框：这个值只能凭手感调，给一个漫无边际的输入框
 * 反而让人不知道填多少。中文 20 字已经是一句话，英文 20 个字母才半句 ——
 * 所以不给单一推荐值，让用户自己试。
 */
export const MIN_POST_CHARS_CHOICES = [0, 20, 40, 80, 150] as const;

export const DEFAULT_SETTINGS: ReadXSettings = {
  rate: 1,
  pitch: 1,
  volume: 1,
  anchorRatio: 0.25,
  autoAdvance: true,
  readAuthor: true,
  skipAds: true,
  skipMediaOnly: true,
  minPostChars: 0,
  voiceOverrides: {},
  readingLang: 'auto',
  hasSeenIntro: false,
  smartFilter: {
    enabled: false,
    mode: 'balanced',
    interests: '',
    llmProvider: 'deepseek',
    llmModel: 'deepseek-chat',
    llmBaseUrl: 'https://api.deepseek.com',
  },
  preferLocal: true,
  overlayEnabled: true,
  overlayCollapsed: false,
  ttsEngine: 'system',
  cloudProvider: DEFAULT_CLOUD_PROVIDER,
  cloudVoices: {},
};

export const settingsItem = storage.defineItem<ReadXSettings>('sync:settings', {
  fallback: DEFAULT_SETTINGS,
});

/**
 * 兼容旧版本的设置。
 *
 * v0.2 把朗读引擎从 `'system' | 'doubao'` 改成 `'system' | 'cloud'` 并引入多服务商，
 * 但**没有迁移已经存下来的值** —— 升级上来的用户存的是 `ttsEngine: 'doubao'`，
 * 在新代码里它既不等于 'system' 也不等于 'cloud'，于是：
 *   - TtsEngineSwitch 判断 `engine === 'cloud'` 为 false → 悄悄退回系统语音
 *   - 设置面板两张卡片都不高亮
 * 症状就是"我明明启用过豆包，音色却还是机器人的"。
 *
 * 这类只有老用户才会遇到的 bug，不写迁移就会一直存在。
 */
/** 存储里可能残留的 v0.1 字段 —— 新代码里已经没有它们了 */
interface LegacyFields {
  doubaoVoices?: Record<string, string>;
  doubaoModel?: string;
}

export function migrate(stored: Partial<ReadXSettings>): ReadXSettings {
  const merged: ReadXSettings = { ...DEFAULT_SETTINGS, ...stored };

  /**
   * 嵌套对象要单独合并。
   *
   * `{ ...DEFAULT_SETTINGS, ...stored }` 只是**浅合并** —— 只要用户存过
   * 一个 `smartFilter`，它就是整体替换，以后往这个对象里加字段，
   * 老用户的设置里永远缺那个字段，读出来是 undefined 然后一路传下去。
   */
  merged.smartFilter = { ...DEFAULT_SETTINGS.smartFilter, ...(stored.smartFilter ?? {}) };

  // 引擎名 doubao → cloud，并记住具体是哪家服务商
  if ((merged.ttsEngine as string) === 'doubao') {
    merged.ttsEngine = 'cloud';
    merged.cloudProvider = 'doubao';
  }

  // 旧的单服务商音色绑定 { lang: voice } → 多服务商结构 { providerId: { lang: voice } }
  const legacyVoices = (stored as LegacyFields).doubaoVoices;
  if (
    legacyVoices &&
    typeof legacyVoices === 'object' &&
    Object.keys(legacyVoices).length > 0 &&
    !merged.cloudVoices?.doubao
  ) {
    merged.cloudVoices = { ...merged.cloudVoices, doubao: legacyVoices };
  }

  return merged;
}

export async function getSettings(): Promise<ReadXSettings> {
  return migrate(await settingsItem.getValue());
}

export async function patchSettings(patch: Partial<ReadXSettings>): Promise<void> {
  await settingsItem.setValue({ ...(await getSettings()), ...patch });
}

export function watchSettings(cb: (settings: ReadXSettings) => void): () => void {
  return settingsItem.watch((next) => cb(migrate(next)));
}
