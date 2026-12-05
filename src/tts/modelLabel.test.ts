import { describe, expect, it } from 'vitest';
import { shortenModel } from './modelLabel';

/**
 * 模型 ID → 控制条上的短标签。
 *
 * 控制条只有一行位置，而这个标签的用处是让用户确认"到底调的是哪个"。
 * 关键信息是**尺寸和精度**（1.7B 还是 0.6B、bf16 还是 4bit），
 * 组织名和采样率都是噪音。
 */

describe('shortenModel', () => {
  it('压掉组织前缀、采样率、变体名', () => {
    expect(shortenModel('mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-bf16')).toBe(
      'Qwen3-TTS 1.7B bf16',
    );
  });

  it('保留尺寸和精度的区别 —— 这是用户真正要看的', () => {
    expect(shortenModel('mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-4bit')).toBe(
      'Qwen3-TTS 0.6B 4bit',
    );
    // 两个必须不一样，否则这个标签就失去意义了
    expect(shortenModel('Qwen3-TTS-12Hz-1.7B-CustomVoice-bf16')).not.toBe(
      shortenModel('Qwen3-TTS-12Hz-0.6B-CustomVoice-4bit'),
    );
  });

  it('本来就是短名的原样返回', () => {
    expect(shortenModel('kokoro')).toBe('kokoro');
  });

  it('其它模型的连字符换成空格', () => {
    expect(shortenModel('mlx-community/VoxCPM1.5-fp16')).toBe('VoxCPM1.5 fp16');
  });

  it('空值不崩', () => {
    expect(shortenModel('')).toBe('');
    expect(shortenModel('   ')).toBe('');
  });

  it('没有组织前缀也能处理', () => {
    expect(shortenModel('deepseek-chat')).toBe('deepseek chat');
  });
});
