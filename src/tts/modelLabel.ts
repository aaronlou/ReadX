/**
 * 把模型 ID 压缩成控制条上能看懂的短标签。
 *
 * 控制条只有一行位置，而模型 ID 长这样：
 *   `mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-bf16`
 * 用户要确认的是"到底调的是哪个" —— 关键是**尺寸和精度**，
 * 组织名、采样率、变体名都是噪音。
 *
 * 这个函数只做删减，不做推断：删完如果还是原样，就原样返回。
 */
export function shortenModel(model: string): string {
  const raw = (model ?? '').trim();
  if (!raw) return '';

  // 只留最后一段（去掉 mlx-community/ 这类组织前缀）
  const last = raw.split('/').filter(Boolean).pop() ?? raw;

  return last
    .replace(/-12Hz/g, '')
    .replace(/-CustomVoice/g, '')
    // 连字符统一换空格，再把产品名修回来 —— 否则 "Qwen3-TTS" 会变成 "Qwen3 TTS"
    .replace(/-/g, ' ')
    .replace(/^Qwen3 TTS/, 'Qwen3-TTS')
    .replace(/\s+/g, ' ')
    .trim();
}
