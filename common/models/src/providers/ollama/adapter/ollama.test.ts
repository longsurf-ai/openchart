// Purpose: Owner tests for the Ollama adapter's request mapping and stream translation.
import { afterEach, expect, test, vi } from "vitest";
import type {
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import { OllamaLanguageModel } from "./language-model";

type FetchRecord = { url: string; init: RequestInit };

const model = new OllamaLanguageModel({
  modelId: "llama3.2:3b",
  baseUrl: "http://127.0.0.1:11434",
});

let fetches: FetchRecord[] = [];
/** Replaces fetch; the SSE stream is the joined chunk bodies plus [DONE]. */
function stubFetch(chunks: object[]) {
  const body = chunks
    .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
    .join("");
  fetches = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init: RequestInit = {}) => {
      fetches.push({ url: String(url), init });
      return new Response(`${body}data: [DONE]\n\n`, { status: 200 });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const BASE_CALL: LanguageModelV4CallOptions = {
  prompt: [
    { role: "system", content: "You are a chart agent." },
    { role: "user", content: [{ type: "text", text: "Explain the dip." }] },
  ],
};

async function collect(stream: ReadableStream<LanguageModelV4StreamPart>) {
  const parts: LanguageModelV4StreamPart[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
  }
  return parts;
}

test("streams assistant text with metadata and usage", async () => {
  stubFetch([
    { choices: [{ delta: { content: "Sellers " }, finish_reason: null }] },
    { choices: [{ delta: { content: "took profit." } }] },
    {
      choices: [{ delta: {}, finish_reason: "stop" }],
      usage: { prompt_tokens: 12, completion_tokens: 5 },
    },
    {},
  ]);
  const result = await model.doStream(BASE_CALL);
  const parts = await collect(result.stream);
  expect(parts.map((part) => part.type)).toEqual([
    "text-start",
    "text-delta",
    "text-delta",
    "text-end",
    "finish",
  ]);
  expect(parts[1]!.type === "text-delta" && parts[1].delta).toBe("Sellers ");
  const finish = parts.at(-1)!;
  if (finish.type !== "finish") throw new Error("expected a finish part");
  expect(finish.usage.inputTokens.total).toBe(12);
  expect(finish.usage.outputTokens.total).toBe(5);
  expect(finish.finishReason).toEqual({ unified: "stop", raw: "stop" });
  const request = JSON.parse(String(fetches[0]!.init.body));
  expect(request.stream).toBe(true);
  expect(request.model).toBe("llama3.2:3b");
  expect(request.messages).toEqual([
    { role: "system", content: "You are a chart agent." },
    {
      role: "user",
      content: [{ type: "text", text: "Explain the dip." }],
    },
  ]);
  expect(fetches[0]!.url).toBe("http://127.0.0.1:11434/v1/chat/completions");
});

test("streams reasoning deltas into a closed reasoning block before text", async () => {
  stubFetch([
    { choices: [{ delta: { reasoning: "thinking" } }] },
    { choices: [{ delta: { reasoning: " hard", content: "Answer" } }] },
    { choices: [{ delta: {}, finish_reason: "stop" }] },
  ]);
  const result = await model.doStream(BASE_CALL);
  const parts = await collect(result.stream);
  expect(parts.map((part) => part.type)).toEqual([
    "reasoning-start",
    "reasoning-delta",
    "reasoning-delta",
    "reasoning-end",
    "text-start",
    "text-delta",
    "text-end",
    "finish",
  ]);
  expect(parts[1]!.type === "reasoning-delta" && parts[1].delta).toBe(
    "thinking",
  );
  expect(parts[2]!.type === "reasoning-delta" && parts[2].delta).toBe(" hard");
});

test("assembles streamed tool calls with accumulated arguments", async () => {
  stubFetch([
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_1",
                function: { name: "fetch_chart", arguments: '{"sym' },
              },
            ],
          },
        },
      ],
    },
    {
      choices: [
        {
          delta: {
            tool_calls: [
              { index: 0, function: { arguments: 'bol": "SOXX"}' } },
            ],
          },
        },
      ],
    },
    { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
  ]);
  const result = await model.doStream({
    ...BASE_CALL,
    toolChoice: { type: "auto" },
    tools: [
      {
        type: "function",
        name: "fetch_chart",
        description: "Fetch bars",
        inputSchema: { type: "object" },
      },
    ],
  });
  const parts = await collect(result.stream);
  expect(parts.map((part) => part.type)).toEqual([
    "tool-input-start",
    "tool-input-delta",
    "tool-input-delta",
    "tool-input-end",
    "tool-call",
    "finish",
  ]);
  const call = parts.find((part) => part.type === "tool-call")!;
  if (call.type !== "tool-call") throw new Error("expected a tool call");
  expect(call.toolName).toBe("fetch_chart");
  expect(call.toolCallId).toBe("call_1");
  expect(JSON.parse(call.input)).toEqual({ symbol: "SOXX" });
  const finish = parts.at(-1)!;
  if (finish.type !== "finish") throw new Error("expected a finish part");
  expect(finish.finishReason).toEqual({
    unified: "tool-calls",
    raw: "tool_calls",
  });
  const request = JSON.parse(String(fetches[0]!.init.body));
  expect(request.tools).toEqual([
    {
      type: "function",
      function: {
        name: "fetch_chart",
        description: "Fetch bars",
        parameters: { type: "object" },
      },
    },
  ]);
  expect(request.tool_choice).toBe("auto");
});

test("maps response format and sampling options onto the request", async () => {
  stubFetch([{ choices: [{ delta: {}, finish_reason: "stop" }] }]);
  await model.doStream({
    ...BASE_CALL,
    temperature: 0.2,
    topP: 0.9,
    seed: 7,
    stopSequences: ["END"],
    maxOutputTokens: 500,
    frequencyPenalty: 1,
    topK: 3,
    responseFormat: { type: "json", schema: { type: "object" } },
  });
  const request = JSON.parse(String(fetches[0]!.init.body));
  expect(request.temperature).toBe(0.2);
  expect(request.top_p).toBe(0.9);
  expect(request.seed).toBe(7);
  expect(request.stop).toEqual(["END"]);
  expect(request.max_tokens).toBe(500);
  expect(request.frequency_penalty).toBe(1);
  expect(request.response_format).toEqual({
    type: "json_schema",
    json_schema: { name: "response", schema: { type: "object" } },
  });
});

test("non-2xx responses reject with the endpoint's body", async () => {
  fetches = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response('{"error":{"message":"model not found"}}', {
          status: 404,
        }),
    ),
  );
  await expect(model.doStream(BASE_CALL)).rejects.toThrow(/HTTP 404/);
});

test("error chunks surface as stream errors and end the stream", async () => {
  stubFetch([
    { choices: [{ delta: { content: "partial" } }] },
    { error: "model is loading" },
  ]);
  const result = await model.doStream(BASE_CALL);
  const reader = result.stream.getReader();
  await expect(async () => {
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
  }).rejects.toThrow(/model is loading/);
});

test("a tool-bearing step finishes as tool-calls even when the endpoint says stop", async () => {
  stubFetch([
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_9",
                function: { name: "open_chart", arguments: '{"symbol"' },
              },
            ],
          },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 7, completion_tokens: 3 },
    },
  ]);
  const result = await model.doStream({
    ...BASE_CALL,
    tools: [
      {
        type: "function",
        name: "open_chart",
        inputSchema: { type: "object" },
      },
    ],
  });
  const parts = await collect(result.stream);
  const finish = parts.at(-1)!;
  if (finish.type !== "finish") throw new Error("expected a finish part");
  console.error("DEBUG_FINISH", JSON.stringify(finish.finishReason ?? null), JSON.stringify(parts.map((p) => p.type)));
  expect(finish.finishReason).toEqual({ unified: "tool-calls", raw: "stop" });
});

test("generate replays the stream into buffered content and finish", async () => {
  stubFetch([
    { choices: [{ delta: { content: "Sellers " } }] },
    { choices: [{ delta: { content: "took profit." } }] },
    {
      choices: [{ delta: {}, finish_reason: "stop" }],
      usage: { prompt_tokens: 9, completion_tokens: 4 },
    },
  ]);
  const result = await model.doGenerate(BASE_CALL);
  const text = result.content.at(0)!;
  if (text.type !== "text") throw new Error("expected text content");
  expect(text.text).toBe("Sellers took profit.");
  expect(result.finishReason).toEqual({ unified: "stop", raw: "stop" });
  expect(result.usage.inputTokens.total).toBe(9);
});
