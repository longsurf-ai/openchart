// Purpose: Creates AI SDK models over the local Ollama server and lists its native models.
import { NoSuchModelError, type ProviderV4 } from "@ai-sdk/provider";
import { z } from "zod";
import { OllamaLanguageModel } from "./language-model";

/** Model directory entry from `GET /api/tags`; unlisted fields stay in the tag. */
export const OllamaModelList = z.object({
  models: z
    .array(
      z.object({
        name: z.string().min(1),
        size: z.number().int().nonnegative().optional(),
        details: z
          .object({
            family: z.string().optional(),
            parameter_size: z.string().optional(),
            quantization_level: z.string().optional(),
            capabilities: z.array(z.string()).optional(),
          })
          .partial()
          .optional(),
        capabilities: z.array(z.string()).optional(),
      }),
    )
    .readonly(),
});

export type OllamaNativeModel = z.infer<typeof OllamaModelList>;

export interface OllamaProviderSettings {
  /** Absolute Ollama server origin, e.g. `http://127.0.0.1:11434`. */
  baseUrl: string;
  /** Extra request headers, e.g. an Authorization bearer for remote Ollama. */
  headers?: Record<string, string>;
}

export interface OllamaProvider extends ProviderV4 {
  /**
   * Lists installed models from the server's `/api/tags` without a prompt.
   * Connection and HTTP failures reject; the binding decides unavailable state.
   * @example const { models } = await provider.discoverModels();
   */
  discoverModels(): Promise<OllamaNativeModel>;
  /** Marks the provider disposed; idempotent, later language models reject. */
  dispose(): Promise<void>;
}

/** Hard cap on model-list reads so a wedged server stays a quick not-ready. */
const READ_TIMEOUT_MS = 10_000;

/**
 * Construction performs no I/O. Ollama keeps conversation state client-side;
 * every request is one HTTP call, so dispose only marks the provider unusable.
 * @example
 * const provider = createOllamaProvider({ baseUrl: "http://127.0.0.1:11434" });
 * try {
 *   const { models } = await provider.discoverModels();
 *   const model = provider.languageModel(models[0]!.name);
 * } finally { await provider.dispose(); }
 */
export function createOllamaProvider(
  settings: OllamaProviderSettings,
): OllamaProvider {
  let disposed = false;
  const guard = () => {
    if (disposed) throw new Error("Ollama provider is disposed");
  };

  return {
    specificationVersion: "v4",
    languageModel: (modelId) => {
      guard();
      if (!modelId.trim())
        throw new NoSuchModelError({ modelId, modelType: "languageModel" });
      return new OllamaLanguageModel({
        modelId,
        baseUrl: settings.baseUrl,
        headers: settings.headers,
      });
    },
    embeddingModel: (modelId) => {
      throw new NoSuchModelError({ modelId, modelType: "embeddingModel" });
    },
    imageModel: (modelId) => {
      throw new NoSuchModelError({ modelId, modelType: "imageModel" });
    },
    discoverModels: async () => {
      guard();
      const response = await fetch(`${settings.baseUrl}/api/tags`, {
        headers: settings.headers,
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      });
      if (!response.ok)
        throw new Error(`Ollama model list failed (HTTP ${response.status})`);
      return OllamaModelList.parse(await response.json());
    },
    async dispose() {
      disposed = true;
    },
  };
}
