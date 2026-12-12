import { isLlmConfigured, isVlmConfigured, type AppConfig } from '../../config';
import { chatCompletion, extractJson, type OpenAiEndpoint } from './openaiClient';
import type { AiProviders, ImageInput, JsonRequest, LLMProvider, VLMProvider } from './types';

export type { AiProviders, LLMProvider, VLMProvider, ImageInput } from './types';

export interface AiLogger {
  warn(obj: unknown, msg?: string): void;
}

export class OpenAiCompatLLM implements LLMProvider {
  constructor(
    private readonly ep: OpenAiEndpoint | null,
    private readonly log: AiLogger = { warn() {} },
    private readonly fetchImpl?: Parameters<typeof chatCompletion>[2],
  ) {}

  get configured() {
    return !!this.ep;
  }

  async completeJson(req: JsonRequest): Promise<unknown | null> {
    if (!this.ep) return null;
    try {
      const text = await chatCompletion(
        this.ep,
        [
          { role: 'system', content: `${req.system}\n只输出一个 JSON，不要输出任何解释文字。` },
          { role: 'user', content: req.user },
        ],
        this.fetchImpl,
      );
      return extractJson(text);
    } catch (e) {
      this.log.warn({ err: (e as Error).message }, 'LLM 调用失败，降级到规则引擎');
      return null;
    }
  }
}

export class OpenAiCompatVLM implements VLMProvider {
  constructor(
    private readonly ep: OpenAiEndpoint | null,
    private readonly log: AiLogger = { warn() {} },
    private readonly fetchImpl?: Parameters<typeof chatCompletion>[2],
  ) {}

  get configured() {
    return !!this.ep;
  }

  async extractProductLabels(images: ImageInput[]): Promise<string[] | null> {
    if (!this.ep || images.length === 0) return null;
    try {
      const text = await chatCompletion(
        this.ep,
        [
          {
            role: 'system',
            content:
              '你是商超订单截图与商品图识别助手。提取图中所有商品名称（含非食材商品），去掉规格、数量、价格与品牌。只输出 JSON：{"items":["商品名",...]}；图片模糊或无商品时输出 {"items":[]}。',
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: '请识别这些图片中的商品名称。' },
              ...images.map((i) => ({ type: 'image_url' as const, image_url: { url: `data:${i.mime};base64,${i.base64}` } })),
            ],
          },
        ],
        this.fetchImpl,
      );
      const json = extractJson(text) as { items?: unknown };
      if (!Array.isArray(json.items)) return null;
      return json.items.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim());
    } catch (e) {
      this.log.warn({ err: (e as Error).message }, 'VLM 调用失败，降级到手动录入提示');
      return null;
    }
  }
}

export function createAiProviders(cfg: AppConfig, log?: AiLogger): AiProviders {
  const llm = isLlmConfigured(cfg)
    ? { baseUrl: cfg.AI_LLM_BASE_URL, apiKey: cfg.AI_LLM_API_KEY, model: cfg.AI_LLM_MODEL, timeoutMs: cfg.AI_TIMEOUT_MS }
    : null;
  const vlm = isVlmConfigured(cfg)
    ? { baseUrl: cfg.AI_VLM_BASE_URL, apiKey: cfg.AI_VLM_API_KEY, model: cfg.AI_VLM_MODEL, timeoutMs: cfg.AI_TIMEOUT_MS }
    : null;
  return { llm: new OpenAiCompatLLM(llm, log), vlm: new OpenAiCompatVLM(vlm, log) };
}
