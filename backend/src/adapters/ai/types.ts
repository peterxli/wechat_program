export interface JsonRequest {
  system: string;
  user: string;
}

/** D4：文本大模型抽象。无 Key / 超时 / 异常一律返回 null，由调用方降级到确定性规则引擎。 */
export interface LLMProvider {
  readonly configured: boolean;
  completeJson(req: JsonRequest): Promise<unknown | null>;
}

export interface ImageInput {
  mime: string;
  base64: string;
}

/** D4：多模态抽象。返回识别到的商品名称标签；不可用时返回 null。 */
export interface VLMProvider {
  readonly configured: boolean;
  extractProductLabels(images: ImageInput[]): Promise<string[] | null>;
}

export interface AiProviders {
  llm: LLMProvider;
  vlm: VLMProvider;
}
