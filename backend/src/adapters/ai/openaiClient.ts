// 标准 OpenAI 兼容协议（/chat/completions）最小客户端。API Key 仅用于请求头，绝不写入日志/错误信息。
type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;
}

export interface OpenAiEndpoint {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

export class AiCallError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiCallError';
  }
}

export async function chatCompletion(
  ep: OpenAiEndpoint,
  messages: ChatMessage[],
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ep.timeoutMs);
  try {
    const url = `${ep.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ep.apiKey}` },
      body: JSON.stringify({ model: ep.model, messages, temperature: 0.2 }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new AiCallError(`AI 服务返回 HTTP ${res.status}`);
    const body = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) throw new AiCallError('AI 服务返回空内容');
    return content;
  } catch (e) {
    if (e instanceof AiCallError) throw e;
    if ((e as Error).name === 'AbortError') throw new AiCallError(`AI 调用超时（>${ep.timeoutMs}ms）`);
    throw new AiCallError('AI 服务网络异常');
  } finally {
    clearTimeout(timer);
  }
}

/** 从模型文本中提取首个完整 JSON（容忍 ```json 围栏与前后说明文字） */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const src = (fenced?.[1] ?? text).trim();
  const start = src.search(/[[{]/);
  if (start < 0) throw new AiCallError('AI 返回内容不含 JSON');
  const open = src[start]!;
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i]!;
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(src.slice(start, i + 1));
        } catch {
          throw new AiCallError('AI 返回 JSON 解析失败');
        }
      }
    }
  }
  throw new AiCallError('AI 返回 JSON 不完整');
}
