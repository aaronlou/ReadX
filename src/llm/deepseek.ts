import type { ContextPacket, Judgement } from '@/context/types';
import { fallbackJudgement, parseJudgement } from '@/context/decide';
import { buildPrompt } from './prompt';

/**
 * DeepSeek 判定。
 *
 * 为什么先用它：接口是 OpenAI 兼容的 `/chat/completions`，而且 DeepSeek 的
 * TTS 已经在这个项目里了 —— 同一个 Key 就能同时做语音和判定，用户不用再申请
 * 第二家的东西。
 */

export const DEEPSEEK_CHAT_ENDPOINT = 'https://api.deepseek.com/chat/completions';
export const DEFAULT_LLM_MODEL = 'deepseek-chat';

export interface JudgeOptions {
  apiKey: string;
  model?: string;
  /** 不含 /chat/completions 的基地址 */
  baseUrl?: string;
  signal?: AbortSignal;
}

export async function judgeWithDeepSeek(
  packet: ContextPacket,
  options: JudgeOptions,
): Promise<Judgement> {
  const { system, user } = buildPrompt(packet);

  const endpoint = `${(options.baseUrl ?? 'https://api.deepseek.com').replace(/\/+$/, '')}/chat/completions`;

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${options.apiKey}`,
      },
      body: JSON.stringify({
        model: options.model?.trim() || DEFAULT_LLM_MODEL,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        // 要 JSON 就明确要，别指望模型自己老实
        response_format: { type: 'json_object' },
        // 判定要可复现：同一条帖子两次读出来分数不一样，用户会觉得这功能在抽风
        temperature: 0,
        max_tokens: 300,
      }),
      signal: options.signal ?? AbortSignal.timeout(8_000),
    });
  } catch (error) {
    return fallbackJudgement(packet.postId, `request failed: ${(error as Error).message}`);
  }

  if (!response.ok) {
    return fallbackJudgement(packet.postId, `http ${response.status}`);
  }

  const body = (await response.json().catch(() => null)) as
    | { choices?: Array<{ message?: { content?: string } }> }
    | null;

  const raw = body?.choices?.[0]?.message?.content ?? '';
  return parseJudgement(raw, packet.postId);
}
