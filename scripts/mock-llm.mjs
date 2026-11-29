#!/usr/bin/env node
/**
 * 假的 OpenAI 兼容 chat/completions 服务，只用于端到端测试。
 *
 *   node scripts/mock-llm.mjs            # 监听 8898
 *   MOCK_LLM_PORT=9001 node scripts/mock-llm.mjs
 *
 * 为什么要这个：智能筛选依赖 LLM 判定，而真调 DeepSeek 有成本、结果不稳定、
 * 还会把测试变慢。这个假服务返回**可控的**判定，于是能在真浏览器里验证：
 *   - 低分帖子真的被跳过、计数真的涨
 *   - 「补读」真的能把跳过的读回来
 *   - 高分帖子不受影响
 *
 * 判定分数由 `POST /__score {"score": N}` 控制，默认 3。
 * 也可以让某条文本里带 `[[score:N]]` 覆盖 —— 方便单条定制。
 */
import { createServer } from 'node:http';

const PORT = Number(process.env.MOCK_LLM_PORT ?? 8898);

let requests = 0;
let defaultScore = 3;
let lastBody = null;

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

const server = createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (url.pathname === '/__stats') {
    json(res, 200, { requests, score: defaultScore, lastBody });
    return;
  }

  if (url.pathname === '/__reset') {
    requests = 0;
    defaultScore = 3;
    lastBody = null;
    json(res, 200, { ok: true });
    return;
  }

  if (url.pathname === '/__score' && req.method === 'POST') {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      try {
        defaultScore = Number(JSON.parse(raw).score ?? 3);
      } catch {
        defaultScore = 3;
      }
      json(res, 200, { ok: true, score: defaultScore });
    });
    return;
  }

  if (url.pathname === '/chat/completions' && req.method === 'POST') {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {
        /* 忽略 */
      }
      lastBody = body;
      requests += 1;

      const userText = body?.messages?.find?.((m) => m.role === 'user')?.content ?? '';
      const override = /\[\[score:(\d)\]\]/.exec(userText);
      const score = override ? Number(override[1]) : defaultScore;

      // 返回一个**故意包在 markdown 里**的 JSON —— 真实模型经常这么干，
      // 顺便验证解析器的容错
      const content = [
        '```json',
        JSON.stringify({
          topics: score >= 3 ? ['ai'] : [],
          score,
          gist: `要点：score=${score}`,
          reason: `mock 返回 ${score} 分`,
        }),
        '```',
      ].join('\n');

      json(res, 200, {
        id: 'mock',
        object: 'chat.completion',
        model: body?.model ?? 'mock',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      });
    });
    return;
  }

  json(res, 404, { error: { message: `no route: ${url.pathname}` } });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`  mock LLM 监听 http://localhost:${PORT}/chat/completions`);
});
