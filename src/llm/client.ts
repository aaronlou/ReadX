import { browser } from '#imports';
import type { ContextPacket, Judgement } from '@/context/types';
import type { LlmJudgeResponse } from '@/types';

/**
 * 内容脚本侧的判定客户端。
 *
 * 真正发请求的是 background —— 那里才有域名权限。这里只负责传话，
 * 并且**绝不抛错**：判定拿不到只是"这条按 3 分处理"，绝不能让整条时间线
 * 因为 LLM 抽风而停住。
 */
export async function requestJudgement(packet: ContextPacket): Promise<Judgement | null> {
  try {
    const response = (await browser.runtime.sendMessage({
      type: 'readx:llm-judge',
      packet,
    })) as LlmJudgeResponse | undefined;

    return response?.ok && response.judgement ? response.judgement : null;
  } catch {
    return null;
  }
}
