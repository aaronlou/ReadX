import type { ReadXSettings } from '@/settings';
import type { CloudTtsSpec } from './providers/types';
import { resolveVoice } from './providers/types';

/**
 * 语音服务商的**回落链**。
 *
 * 用户的目标很直接：能白嫖就白嫖。本地服务（自己跑的 Kokoro 之类）免费、
 * 不限量、音频不出机器，只要它在跑就没理由走收费接口；本机没起来时连接会被
 * 立刻拒绝，回落到在线服务几乎无感。
 *
 * 这两件事拆成纯函数放这里，是因为 background 那个入口不好测，而这块逻辑
 * 恰恰最容易出错 —— 状态码判断错一次就会把能用的本地服务冷落一分钟。
 */

/** 本地服务被判定不可用后的冷却时间 */
export const LOCAL_COOLDOWN_MS = 60_000;

export interface ChainInput {
  /** 用户选定的服务商 */
  primary: CloudTtsSpec;
  preferLocal: boolean;
  /** 本地服务冷却到什么时候（0 表示没在冷却） */
  localDownAt: number;
  now: number;
  /** 注册表里查服务商，测试时可注入 */
  find: (id: string) => CloudTtsSpec | undefined;
}

/**
 * 决定这次按什么顺序试哪些服务商。
 *
 * 返回数组的第一项是首选。只有 `preferLocal` 打开、首选不是本地、
 * 且本地不在冷却期时，才会把本地排到前面。
 */
export function buildProviderChain(input: ChainInput): CloudTtsSpec[] {
  const { primary, preferLocal, localDownAt, now, find } = input;

  if (!preferLocal) return [primary];
  if (primary.id === 'local') return [primary];
  if (now < localDownAt) return [primary];

  const local = find('local');
  return local ? [local, primary] : [primary];
}

/**
 * 失败了要不要把本地标记为不可用。
 *
 * **只有"根本没连上"才算。** HTTP 4xx/5xx 说明服务是在的，只是这次请求
 * 有问题（音色名写错、内容审核之类）—— 因为一次请求出错就把本地冷落一分钟，
 * 会让一个能用的免费服务被无端跳过。
 */
export function shouldMarkLocalDown(candidateId: string, code?: number | string): boolean {
  return candidateId === 'local' && code === undefined;
}

export interface VoiceLookup {
  providerId: string;
  voice: string;
  lang: string;
}

/**
 * 某个候选服务商该用哪个音色。
 *
 * 换服务商就得换音色：两家的 ID 是两套完全不同的东西
 * （`af_heart` vs `stella`），把 A 家的 id 发给 B 家只会换来一个 400。
 *
 * 首选候选直接用内容脚本算好的那个（它可能来自用户手动绑定）；
 * 备选候选按语言重新解析。
 */
export function voiceForCandidate(
  candidate: CloudTtsSpec,
  message: VoiceLookup,
  settings: ReadXSettings,
): string | undefined {
  if (candidate.id === message.providerId) return message.voice;
  return resolveVoice(candidate, message.lang || 'en', settings.cloudVoices[candidate.id] ?? {});
}
