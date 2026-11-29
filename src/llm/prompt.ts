import type { ContextPacket } from '@/context/types';

/**
 * 判定用的 prompt。
 *
 * 这份 prompt 的每一条规则都是为了让判定**稳**而写的，改动前先想清楚
 * 会不会破坏下面这几点：
 *
 *   - 判的是**整段上下文**，不是单条文字（否则「完全同意」永远 0 分）
 *   - **不确定时给 3 分**（宁可多读一条，不要静默漏掉）
 *   - 只输出 JSON（解析器虽然容错，但别指望它救每一次）
 */

const SYSTEM = `你是一个信息筛选器，帮用户从 X（Twitter）时间线里挑出值得花时间的内容。

用户只关心三个方向：
- ai      AI 技术：模型、架构、推理、训练、工程实践、工具链
- product 产品创新：0→1 的产品设计、交互形态、功能取舍
- growth  用户增长：获客、留存、转化、增长实验、渠道

判断这条帖子（连同它给出的上下文）对这三个方向的价值，打 0-5 分：

  5 = 有实质信息，读完确实有收获
  4 = 有观点或数据，值得读全文
  3 = 有一点信息，一句话能说完
  2 = 主要是情绪、表态、玩梗，信息量很低
  1 = 纯噪音（打卡、问好、无内容的转发）
  0 = 与这三个方向都无关

规则（很重要）：
1. 判的是**整段上下文**，不是单条文字。引用帖和 nearby 是这条帖子真实的语境。
2. 「完全同意」「This 👇」「+1」这类本身没内容，要看它引用/回复的是什么再判。
3. 只有链接没有自己评论的，按链接可能的主题判，通常是 2。
4. 同一个人的连续推文（thread）要当成一个整体看。
5. **不确定时给 3 分。** 多读一条的代价远小于漏掉一条重要的。
6. gist 用语言代码 "{{GIST_LANG}}" 对应的语言写，一句话，不超过 60 字。

只输出一个 JSON 对象，不要任何其它文字、不要 markdown 代码块：
{"topics":["ai"],"score":4,"gist":"一句话要点","reason":"一句话说明为什么给这个分"}`;

function renderPacket(packet: ContextPacket): string {
  const lines: string[] = [];

  if (packet.interests.trim()) {
    lines.push(`用户补充的关注点：${packet.interests.trim()}`, '');
  }

  lines.push('【当前帖子】');
  lines.push(`@${packet.main.handle || 'someone'}（${packet.main.author || '未知'}）：`);
  lines.push(packet.main.text || '（没有文字）');
  if (packet.main.replyTo) lines.push(`（这是在回复 @${packet.main.replyTo}）`);
  if (packet.main.threadHead) lines.push('（这是同一串推文的开头，后面还有后续）');

  if (packet.quoted) {
    lines.push('', '【它引用的帖子】');
    lines.push(`@${packet.quoted.handle || 'someone'}（${packet.quoted.author || '未知'}）：`);
    lines.push(packet.quoted.text);
  }

  if (packet.nearby.length) {
    lines.push('', '【同一话题下，之前几条】');
    for (const item of packet.nearby) {
      const why =
        item.why === 'sameAuthor' ? '同一作者' : item.why === 'sameQuote' ? '引用同一帖' : '刚才';
      lines.push(`@${item.author || '未知'}（${why}）：${item.text}`);
    }
  }

  lines.push('', '请判断，只输出 JSON。');
  return lines.join('\n');
}

export interface BuiltPrompt {
  system: string;
  user: string;
}

export function buildPrompt(packet: ContextPacket): BuiltPrompt {
  return {
    system: SYSTEM.replace('{{GIST_LANG}}', packet.gistLang || 'zh'),
    user: renderPacket(packet),
  };
}
