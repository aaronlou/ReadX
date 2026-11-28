import { describe, expect, it } from 'vitest';
import { LOCAL_COOLDOWN_MS, buildProviderChain, shouldMarkLocalDown, voiceForCandidate } from './fallback';
import { findCloudProvider } from './providers';
import { DEFAULT_SETTINGS } from '@/settings';
import type { CloudTtsSpec } from './providers/types';

/**
 * 回落链：本地免费服务优先，不可用再走在线服务。
 *
 * 这块逻辑最容易出错、代价也最直接：
 *   - 链排错 → 明明本地能用却在花钱
 *   - 冷却判断错 → 一次 400 就把能用的免费服务冷落一分钟
 *   - 音色不换 → 把 `af_heart` 发给 DeepSeek，必然 400
 */

const local = findCloudProvider('local')!;
const deepseek = findCloudProvider('deepseek')!;
const openai = findCloudProvider('openai')!;

const now = 1_000_000;

function chain(input: {
  primary: CloudTtsSpec;
  preferLocal?: boolean;
  localDownAt?: number;
}) {
  return buildProviderChain({
    primary: input.primary,
    preferLocal: input.preferLocal ?? true,
    localDownAt: input.localDownAt ?? 0,
    now,
    find: findCloudProvider,
  }).map((spec) => spec.id);
}

describe('buildProviderChain', () => {
  it('开着「优先本地」时，本地排在选定的服务商前面', () => {
    expect(chain({ primary: deepseek })).toEqual(['local', 'deepseek']);
  });

  it('关掉「优先本地」就只用选定的那个', () => {
    expect(chain({ primary: deepseek, preferLocal: false })).toEqual(['deepseek']);
  });

  it('选定的就是本地时不要重复', () => {
    expect(chain({ primary: local })).toEqual(['local']);
  });

  it('本地在冷却期时直接走备选', () => {
    expect(chain({ primary: deepseek, localDownAt: now + 1 })).toEqual(['deepseek']);
  });

  it('冷却到期后重新启用本地', () => {
    expect(chain({ primary: deepseek, localDownAt: now - 1 })).toEqual(['local', 'deepseek']);
  });

  it('冷却时长是一分钟', () => {
    expect(LOCAL_COOLDOWN_MS).toBe(60_000);
  });

  it('注册表里没有本地服务时退化成一个候选', () => {
    const result = buildProviderChain({
      primary: openai,
      preferLocal: true,
      localDownAt: 0,
      now,
      find: (id) => (id === 'local' ? undefined : findCloudProvider(id)),
    });
    expect(result.map((s) => s.id)).toEqual(['openai']);
  });
});

describe('shouldMarkLocalDown', () => {
  it('连不上（没有状态码）才标记本地不可用', () => {
    expect(shouldMarkLocalDown('local', undefined)).toBe(true);
  });

  it('HTTP 4xx/5xx 不标记 —— 服务在，只是这次请求有问题', () => {
    // 音色名写错换来一个 400，不该因此把能用的免费服务冷落一分钟
    expect(shouldMarkLocalDown('local', 400)).toBe(false);
    expect(shouldMarkLocalDown('local', 500)).toBe(false);
  });

  it('备选服务商失败不影响本地状态', () => {
    expect(shouldMarkLocalDown('deepseek', undefined)).toBe(false);
  });
});

describe('voiceForCandidate', () => {
  const settings = { ...DEFAULT_SETTINGS };

  it('首选候选直接用内容脚本算好的音色', () => {
    expect(
      voiceForCandidate(deepseek, { providerId: 'deepseek', voice: 'tide', lang: 'zh' }, settings),
    ).toBe('tide');
  });

  it('回落时要按新服务商的语言默认值重挑', () => {
    // 把本地的 af_heart 发给 DeepSeek 必然 400 —— 必须换成 stella
    expect(
      voiceForCandidate(deepseek, { providerId: 'local', voice: 'af_heart', lang: 'zh' }, settings),
    ).toBe('stella');
  });

  it('中文走本地时挑中文音色', () => {
    expect(
      voiceForCandidate(local, { providerId: 'deepseek', voice: 'stella', lang: 'zh' }, settings),
    ).toBe('zf_xiaoxiao');
  });

  it('用户手动绑定过音色时优先用绑定的', () => {
    const bound = {
      ...DEFAULT_SETTINGS,
      cloudVoices: { deepseek: { zh: 'tide' } },
    };
    expect(
      voiceForCandidate(deepseek, { providerId: 'local', voice: 'af_heart', lang: 'zh' }, bound),
    ).toBe('tide');
  });

  it('语言为空时不能崩，退回兜底音色', () => {
    expect(
      voiceForCandidate(local, { providerId: 'deepseek', voice: 'stella', lang: '' }, settings),
    ).toBeTruthy();
  });
});
