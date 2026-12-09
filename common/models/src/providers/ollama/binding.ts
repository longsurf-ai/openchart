// Purpose: Ollama as OpenChart's native provider: discovery, catalog enrichment, quota, and request policy.
import type { ModelsDev } from "@openchart/models/catalog";
import type {
  AvailableModel,
  ModelProvider,
} from "@openchart/models/model-provider";
import { OLLAMA, classifyModels } from "@openchart/models/model-tiers";
import type { NativeProvider } from "@openchart/models/native-provider";
import { z } from "zod";
import {
  createOllamaProvider,
  type OllamaNativeModel,
  type OllamaProvider,
} from "@openchart/models/providers/ollama/adapter/index";
import { catalogModelMetadata } from "@openchart/models/providers/model-catalog";
import { ollamaTierNumber, tierTable } from "./tiers";

/** Default origin of a host-local Ollama daemon. */
export const DEFAULT_BASE_URL = "http://127.0.0.1:11434";

/** Creation settings accepted by this binding; unknown keys fail closed. */
export const OllamaBindingSettings = z
  .object({
    /** Host enablement is the registry's concern; the binding records it only. */
    enabled: z.boolean().optional(),
    baseUrl: z
      .string()
      .url()
      .default(DEFAULT_BASE_URL)
      .refine(
        (value) => value.startsWith("http://") || value.startsWith("https://"),
        { message: "Ollama origin must be an http(s) URL" },
      ),
  })
  .strict();

function enrichModel(
  model: OllamaNativeModel["models"][number],
  catalog: ModelsDev.Model | undefined,
): AvailableModel {
  const metadata = catalogModelMetadata(catalog);
  const capabilities = model.capabilities ?? model.details?.capabilities ?? [];
  const parameterSize = model.details?.parameter_size;
  const tier = ollamaTierNumber(parameterSize);
  return {
    ...metadata,
    kind: "language",
    providerID: OLLAMA,
    id: model.name,
    name: model.name,
    ...(parameterSize && { description: `${parameterSize} · Ollama` }),
    ...(tier !== undefined && { tier }),
    capabilities: {
      ...metadata.capabilities,
      // The endpoint accepts temperature on every chat model.
      temperature: true,
      reasoning: capabilities.includes("thinking"),
      toolcall: capabilities.includes("tools"),
      // Vision models embed images in text content over chat completions.
      attachment: capabilities.includes("vision"),
      // The chat endpoint takes text and images only.
      input: {
        text: true,
        audio: false,
        image: capabilities.includes("vision"),
        video: false,
        pdf: false,
      },
      output: {
        text: true,
        audio: false,
        image: false,
        video: false,
        pdf: false,
      },
    },
  };
}

// @agent invariant: construction contains only stable binding policy. The
// reusable model handle is stateless and request work happens client-side.
/**
 * Creates a lazy binding whose discovery probes the server's model directory.
 * An unreachable server reports `not_installed`: OpenChart treats it as absent
 * runtime, not an account to authenticate. Construction performs no I/O; the
 * host owns the Ollama daemon itself.
 * @example
 * const binding = ollama.createModelProvider(catalog, "", { baseUrl });
 * try {
 *   const available = await binding.discover();
 *   if (available.status === "ready") binding.sdk.languageModel(available.provider.models[0]!.id);
 * } finally { await binding.dispose(); }
 */
function createOllamaModelProvider(
  catalog: ReturnType<typeof ModelsDev.create>,
  _executable: string,
  settings?: Readonly<Record<string, unknown>>,
): ModelProvider {
  let sdk: OllamaProvider | undefined;
  let disposed = false;
  function getSDK(): OllamaProvider {
    if (sdk) return sdk;
    const parsed = OllamaBindingSettings.safeParse(settings ?? {});
    if (!parsed.success)
      throw new Error(
        `Ollama settings are invalid: ${parsed.error.issues
          .map((issue) => `${issue.path.join(".") || ""} ${issue.message}`)
          .join("; ")}`,
      );
    return (sdk = createOllamaProvider({ baseUrl: parsed.data.baseUrl }));
  }

  return {
    id: OLLAMA,
    get sdk() {
      if (disposed) throw new Error("Ollama binding is disposed");
      return getSDK();
    },
    async discover() {
      const native = await getSDK()
        .discoverModels()
        .catch(() => undefined);
      if (disposed) throw new Error("Ollama binding is disposed");
      if (!native) return { status: "not_installed" as const };
      const providers = await catalog.get();
      const models = native.models.map((model) =>
        enrichModel(
          model,
          // Catalog names differ from local tags; enrichment matches exact ids only.
          providers.ollama?.models[model.name],
        ),
      );
      return {
        status: "ready" as const,
        provider: {
          id: OLLAMA,
          name: "Ollama",
          models: classifyModels(
            tierTable(models.map(({ tier, id }) => ({ tier, id }))),
            models,
          ),
        },
      };
    },
    async readQuota() {
      // A local daemon has no plan, meters, or account to meter.
      return { status: "not_applicable" as const };
    },
    dispose: async () => {
      disposed = true;
      await sdk?.dispose();
    },
  };
}

/**
 * Ollama is a plain chat endpoint: host tools execute inside the SDK's own
 * request loop and the adapter reads no native approval policy, so the request
 * options stay empty. The mapping exists to keep the binding's surface uniform.
 * @example
 * const providerOptions = {[ollama.sdkKey]: ollama.requestOptions(context)};
 */
function ollamaRequestOptions(): Record<string, unknown> {
  // Ollama chat is a plain endpoint: cwd, tools, and approvals are host-local.
  return {};
}

/**
 * Ollama as OpenChart's native provider.
 * @example
 * const binding = ollama.createModelProvider(catalog, "", { baseUrl });
 */
export const ollama = {
  id: OLLAMA,
  sdkKey: "ollama",
  createModelProvider: createOllamaModelProvider,
  requestOptions: ollamaRequestOptions,
} satisfies NativeProvider;
