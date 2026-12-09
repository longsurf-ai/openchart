// Purpose: Owner tests for the Ollama binding's settings, discovery, and quota policy.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ModelsDev } from "@openchart/models/catalog";
import { OLLAMA, TIER2, resolveModelTier } from "@openchart/models/model-tiers";
import {
  AvailableProvider,
  type ModelProvider,
  type ProviderDiscoveryResult,
} from "@openchart/models/model-provider";
import type { NativeProvider } from "@openchart/models/native-provider";
import { ollama } from "./binding";

const bindings: ModelProvider[] = [];

const catalog = {
  get: vi.fn<() => Promise<Record<string, ModelsDev.Provider>>>(),
};

const DEFAULT_TAGS = {
  models: [
    {
      name: "qwen3:1.7b",
      size: 1_400_000_000,
      details: {
        parameter_size: "1.7B",
        capabilities: ["completion"],
      },
    },
    {
      name: "llama3.1:8b",
      size: 4_900_000_000,
      details: {
        parameter_size: "8B",
        capabilities: ["completion", "tools"],
      },
    },
    {
      name: "qwen2.5-coder:14b",
      details: { parameter_size: "14B" },
      capabilities: ["tools", "thinking", "vision"],
    },
    {
      name: "llama3.3:70b",
      details: { parameter_size: "70B", capabilities: ["tools"] },
    },
  ],
};

let fetches: { url: string; init?: RequestInit }[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  catalog.get.mockResolvedValue({});
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(bindings.splice(0).map((binding) => binding.dispose()));
});

function makeBinding(settings?: Readonly<Record<string, unknown>>) {
  const binding = ollama.createModelProvider(catalog, "", settings);
  bindings.push(binding);
  return binding;
}

function ready(result: ProviderDiscoveryResult) {
  if (result.status !== "ready")
    throw new Error(`Expected ready, got ${result.status}`);
  return result.provider;
}

/** Pins the model directory response for discovery and language reads. */
function stubTags(payload: object | Error) {
  fetches = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      fetches.push({ url: String(url), init });
      if (payload instanceof Error) throw payload;
      return new Response(JSON.stringify(payload), { status: 200 });
    }),
  );
}

test("discovery probes the default origin and classifies by parameter size", async () => {
  stubTags(DEFAULT_TAGS);
  const binding = makeBinding({ baseUrl: "http://127.0.0.1:11434" });
  const provider = AvailableProvider.parse(ready(await binding.discover()));
  expect(provider.id).toBe(OLLAMA);
  expect(provider.name).toBe("Ollama");
  expect(provider.models.map((model) => model.id)).toEqual([
    "llama3.3:70b",
    "qwen2.5-coder:14b",
    "llama3.1:8b",
    "qwen3:1.7b",
  ]);
  const tier2 = resolveModelTier(OLLAMA, TIER2, provider.models);
  expect(tier2?.id).toBe("llama3.1:8b");
  expect(tier2?.tier).toBe(2);
  const coder = provider.models.find(
    (model) => model.id === "qwen2.5-coder:14b",
  )!;
  expect(coder.capabilities.toolcall).toBe(true);
  expect(coder.capabilities.reasoning).toBe(true);
  expect(coder.capabilities.attachment).toBe(true);
  expect(coder.capabilities.temperature).toBe(true);
  expect(coder.tier).toBe(3);
  const small = provider.models.find((model) => model.id === "qwen3:1.7b")!;
  expect(small.capabilities.toolcall).toBe(false);
  expect(small.tier).toBe(1);
  expect(small.description).toBe("1.7B · Ollama");
  expect(fetches[0]!.url).toBe("http://127.0.0.1:11434/api/tags");
});

test("unreachable server reports the absent runtime, never a failure", async () => {
  stubTags(new Error("connect ECONNREFUSED 127.0.0.1:11434"));
  const binding = makeBinding({ baseUrl: "http://127.0.0.1:11434" });
  const result = await binding.discover();
  expect(result.status).toBe("not_installed");
});

test("quota is never applicable to a local daemon", async () => {
  stubTags(DEFAULT_TAGS);
  const binding = makeBinding({ baseUrl: "http://127.0.0.1:11434" });
  await expect(binding.readQuota()).resolves.toEqual({
    status: "not_applicable",
  });
});

test("models without a family keep server-reported capability facts", async () => {
  stubTags({
    models: [{ name: "glm-5.4:cloud", details: { parameter_size: "744B" } }],
  });
  const binding = makeBinding({ baseUrl: "http://127.0.0.1:11434" });
  const provider = ready(await binding.discover());
  const model = provider.models.find(
    (candidate) => candidate.id === "glm-5.4:cloud",
  )!;
  expect(model.tier).toBe(5);
  // Capability facts default false when the server reports none.
  expect(model.capabilities.toolcall).toBe(false);
  expect(model.capabilities.input.text).toBe(true);
});

test("invalid settings reject at SDK construction, never discovery time", () => {
  const binding = makeBinding({ baseUrl: "not a url" });
  expect(() => binding.sdk).toThrow(/invalid/i);
});

test("the registry's decoded settings payload stays accepted", async () => {
  stubTags({ models: [{ name: "llama3.1:8b", details: { parameter_size: "8B" } }] });
  const binding = makeBinding({ enabled: true });
  const provider = ready(await binding.discover());
  expect(provider.models.map((model) => model.id)).toEqual(["llama3.1:8b"]);
});

test("request options stay empty: tools are the host's own loop", () => {
  expect(ollama.requestOptions()).toEqual({});
  // The interface passes a request context; the plain endpoint needs none of it.
  expect(
    ollama satisfies NativeProvider,
    "binding stays substitutable for any host context",
  ).toBe(ollama);
});

test("sdk key and identity match the product tier constants", () => {
  expect(ollama.id).toBe("ollama");
  expect(ollama.sdkKey).toBe("ollama");
});
