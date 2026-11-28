import { afterEach, describe, expect, it, vi } from 'vitest';
import { deepseekSpec } from './deepseek';
import { describeHttpFailure } from './types';
import { en } from '../../test/i18n';
import type { SynthesizeRequest } from './types';

/**
 * DeepSeek 语音合成。
 *
 * 文档：https://api-docs.deepseek.com/zh-cn/guides/tts
 *
 * 重点是请求形状 —— 这个接口的字段名和别家都不一样
 * （`voice_id` 不是 `voice`，`format` 不是 `response_format`），
 * 写错了接口只会回一个 400，很难看出是哪一项的问题。
 */

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

let captured: Captured | null = null;

function installFetch(response: {
  status?: number;
  json?: unknown;
  binary?: ArrayBuffer;
  contentType?: string;
  throwError?: Error;
}) {
  captured = null;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    captured = {
      url,
      headers: (init.headers ?? {}) as Record<string, string>,
      body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
    };
    if (response.throwError) throw response.throwError;

    const status = response.status ?? 200;
    return {
      ok: status < 400,
      status,
      headers: { get: () => response.contentType ?? 'audio/wav' },
      json: async () => response.json ?? {},
      arrayBuffer: async () => response.binary ?? new Uint8Array([1, 2, 3]).buffer,
    };
  });
}

function request(overrides: Partial<SynthesizeRequest> = {}): SynthesizeRequest {
  return { text: '你好', voice: 'stella', credentials: { apiKey: 'sk-test' }, ...overrides };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DeepSeek spec', () => {
  it('请求形状：端点、鉴权、字段名', async () => {
    installFetch({});

    await deepseekSpec.synthesize(request());

    expect(captured?.url).toBe('https://api.deepseek.com/v1/tools/tts');
    expect(captured?.headers.Authorization).toBe('Bearer sk-test');
    // ⚠️ 字段名和别家不同：voice_id / format，不是 voice / response_format
    expect(captured?.body).toMatchObject({
      text: '你好',
      voice_id: 'stella',
      format: 'wav',
    });
    expect(captured?.body).not.toHaveProperty('voice');
    expect(captured?.body).not.toHaveProperty('response_format');
  });

  it('不指定音色时用默认的 stella', async () => {
    installFetch({});
    await deepseekSpec.synthesize(request({ voice: '' }));
    expect(captured?.body.voice_id).toBe('stella');
  });

  it('要 wav，并让服务端滤掉 markdown 记号', async () => {
    // 帖子正文不是 markdown，但有人写 **加粗**。不滤的话会念出"星号星号"。
    installFetch({});
    await deepseekSpec.synthesize(request());
    expect(captured?.body.format).toBe('wav');
    expect(captured?.body.filter_markdown).toBe(true);
  });

  it('返回 wav 的 MIME 类型', async () => {
    installFetch({ contentType: 'audio/wav' });
    const result = await deepseekSpec.synthesize(request());
    expect(result.mimeType).toBe('audio/wav');
    expect(result.audio).toBeTruthy();
  });

  it('空文本直接拒绝，不发请求', async () => {
    installFetch({});
    await expect(deepseekSpec.synthesize(request({ text: '  ' }))).rejects.toThrow();
    expect(captured).toBeNull();
  });

  it('空音频算失败', async () => {
    installFetch({ binary: new ArrayBuffer(0) });
    await expect(deepseekSpec.synthesize(request())).rejects.toThrow(
      en('provider_deepseek_errEmptyAudio'),
    );
  });

  it('一个 API Key 就算配置好了', () => {
    expect(deepseekSpec.isConfigured({})).toBe(false);
    expect(deepseekSpec.isConfigured({ apiKey: 'sk-x' })).toBe(true);
  });

  it('音色语言无关，所以不给每种语言指定默认值', () => {
    expect(deepseekSpec.defaultVoiceByLang).toEqual({});
    expect(deepseekSpec.fallbackVoice).toBe('stella');
  });
});

describe('DeepSeek 的错误提示要能指导下一步', () => {
  it('内容审核拦截时，不能说"稍后重试"', async () => {
    // 官方文档：400 且消息里有 `Content Exists Risk`。
    // 重试一万次也不会过，得告诉用户换一条或换服务商。
    installFetch({
      status: 400,
      json: { error: { message: 'Content Exists Risk', code: 'content_filter' } },
    });

    await expect(deepseekSpec.synthesize(request())).rejects.toMatchObject({
      hint: en('provider_deepseek_errContentRisk'),
    });
  });

  it('504 合成超时单独提示', async () => {
    installFetch({ status: 504, json: { error: { message: 'timeout' } } });
    await expect(deepseekSpec.synthesize(request())).rejects.toMatchObject({
      hint: en('provider_deepseek_errTimeout'),
    });
  });

  it('429 仍然是并发超限', async () => {
    installFetch({ status: 429, json: { error: { message: 'too many' } } });
    await expect(deepseekSpec.synthesize(request())).rejects.toMatchObject({
      hint: en('provider_common_errRateLimited'),
    });
  });

  it('没有 code 的 400 给通用建议，不是"稍后重试"', async () => {
    installFetch({ status: 400, json: { error: { message: 'bad' } } });
    await expect(deepseekSpec.synthesize(request())).rejects.toMatchObject({
      hint: en('provider_deepseek_errBadRequest'),
    });
  });

  it('连不上时的提示要同时提到网络和授权', async () => {
    // 同样是 `Failed to fetch`，原因可能是 VPN/代理，也可能是没给
    // api.deepseek.com 授权 —— 只说"检查网络"会把后一种人引到错误方向。
    installFetch({ throwError: new TypeError('Failed to fetch') });
    await expect(deepseekSpec.synthesize(request())).rejects.toMatchObject({
      hint: en('provider_common_errNetworkHint', ['api.deepseek.com']),
    });
  });

  it('认证失败沿用通用的 401 提示', () => {
    expect(describeHttpFailure(401, 'DeepSeek')).toBe(en('provider_common_errAuth', ['DeepSeek']));
  });
});

describe('计费字符的换算', () => {
  // 官方：汉字算 2 个计费字符，其它算 1 个；单请求上限 10,000 计费字符。
  // 也就是说纯中文最多 5,000 字。maxChars 是照这个定的（取 4000 留余量）。
  it('maxChars 要给汉字留出翻倍的余量', () => {
    expect(deepseekSpec.maxChars).toBeLessThanOrEqual(5000);
  });

  it('分块要小 —— 只有 wav，体积是 mp3 的好几倍', () => {
    // 24kHz/16bit/单声道 = 48 KB/s。100 字约 20~25 秒，约 1 MB。
    expect(deepseekSpec.chunkChars).toBeDefined();
    expect(deepseekSpec.chunkChars!).toBeLessThanOrEqual(120);
  });
});
