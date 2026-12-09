// Purpose: Implements the AI SDK language model over Ollama's OpenAI-compatible endpoint.
import {
  APICallError,
  type LanguageModelV4,
  type LanguageModelV4CallOptions,
  type LanguageModelV4FinishReason,
  type LanguageModelV4FunctionTool,
  type LanguageModelV4StreamPart,
  type LanguageModelV4Usage,
  type SharedV4Warning,
} from "@ai-sdk/provider";
import { generateId } from "@ai-sdk/provider-utils";
import { collectGeneration } from "@openchart/models/providers/generate";
import { convertPrompt, convertToolChoice, convertTools } from "./convert";

export const OLLAMA_PROVIDER = "ollama";

/** Usage counts the endpoint may attach to the final chunk. */
interface OllamaChunkUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

interface OllamaStreamChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      reasoning?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: OllamaChunkUsage;
  error?: { message?: string } | string;
}

export interface OllamaLanguageModelOptions {
  modelId: string;
  /** Absolute Ollama server origin, e.g. `http://127.0.0.1:11434`. */
  baseUrl: string;
  /** Extra request headers, e.g. an Authorization bearer for remote Ollama. */
  headers?: Record<string, string>;
}

function usage(report: OllamaChunkUsage | undefined): LanguageModelV4Usage {
  return {
    inputTokens: {
      total: report?.prompt_tokens,
      noCache: report?.prompt_tokens,
      cacheRead: undefined,
      cacheWrite: undefined,
    },
    outputTokens: {
      total: report?.completion_tokens,
      text: report?.completion_tokens,
      reasoning: undefined,
    },
    ...(report && {
      raw: {
        prompt_tokens: report.prompt_tokens,
        completion_tokens: report.completion_tokens,
      },
    }),
  };
}

function finishReason(
  raw: string | null | undefined,
): LanguageModelV4FinishReason {
  const rawValue = raw === null ? undefined : raw;
  switch (rawValue ?? "stop") {
    case "stop":
      return { unified: "stop", raw: rawValue };
    case "length":
      return { unified: "length", raw: rawValue };
    case "tool_calls":
      return { unified: "tool-calls", raw: rawValue };
    case "content_filter":
      return { unified: "content-filter", raw: rawValue };
    default:
      return { unified: "other", raw: rawValue };
  }
}

/**
 * One HTTP request per call; stateless besides the model id, matching the
 * endpoint's request-per-turn protocol. OpenChart tools execute client-side in
 * the SDK's own loop, so the model returns text, reasoning, and tool-call
 * deltas. Abort drops the response reader and closes the socket.
 * @example const model = ollamaProvider.languageModel("llama3.2:3b");
 */
export class OllamaLanguageModel implements LanguageModelV4 {
  readonly specificationVersion = "v4" as const;
  readonly provider = OLLAMA_PROVIDER;
  readonly supportedUrls = {};
  readonly modelId: string;

  constructor(private readonly options: OllamaLanguageModelOptions) {
    this.modelId = options.modelId;
  }

  async doStream(
    call: LanguageModelV4CallOptions,
  ): Promise<Awaited<ReturnType<LanguageModelV4["doStream"]>>> {
    call.abortSignal?.throwIfAborted();
    const warnings: SharedV4Warning[] = [];
    if (call.topK !== undefined)
      warnings.push({
        type: "other",
        message: "The OpenAI-compatible endpoint has no top-k setting.",
      });

    const tools = call.tools
      ? convertTools(call.tools as LanguageModelV4FunctionTool[])
      : undefined;
    const body: Record<string, unknown> = {
      model: this.modelId,
      messages: convertPrompt(call.prompt),
      stream: true,
      ...(call.maxOutputTokens !== undefined && {
        max_tokens: call.maxOutputTokens,
      }),
      ...(call.temperature !== undefined && { temperature: call.temperature }),
      ...(call.topP !== undefined && { top_p: call.topP }),
      ...(call.seed !== undefined && { seed: call.seed }),
      ...(call.stopSequences !== undefined && { stop: call.stopSequences }),
      ...(call.frequencyPenalty !== undefined && {
        frequency_penalty: call.frequencyPenalty,
      }),
      ...(call.presencePenalty !== undefined && {
        presence_penalty: call.presencePenalty,
      }),
      ...(call.responseFormat?.type === "json" && {
        response_format: call.responseFormat.schema
          ? {
              type: "json_schema",
              json_schema: {
                name: call.responseFormat.name ?? "response",
                schema: call.responseFormat.schema as Record<string, unknown>,
              },
            }
          : { type: "json_object" },
      }),
      ...(tools &&
        tools.length > 0 && {
          tools,
          tool_choice: convertToolChoice(call.toolChoice, tools) ?? "auto",
        }),
      stream_options: { include_usage: true },
    };

    const url = `${this.options.baseUrl}/v1/chat/completions`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...this.options.headers,
      },
      body: JSON.stringify(body),
      signal: call.abortSignal,
    });
    if (!response.ok || !response.body) {
      const responseBody = await response.text().catch(() => undefined);
      throw new APICallError({
        message: `Ollama request failed (HTTP ${response.status})`,
        url,
        requestBodyValues: body,
        ...(responseBody !== undefined && {
          responseBody,
          data: responseBody,
        }),
        statusCode: response.status,
        isRetryable: response.status === 429 || response.status >= 500,
      });
    }
    const headers = Object.fromEntries(response.headers.entries());

    let controller!: ReadableStreamDefaultController<LanguageModelV4StreamPart>;
    const stream = new ReadableStream<LanguageModelV4StreamPart>({
      start: (next) => {
        controller = next;
      },
    });

    const textId = generateId();
    const reasoningId = generateId();
    let textOpen = false;
    let reasoningOpen = false;
    let finish: { raw: string } | undefined;
    let chunkUsage: OllamaChunkUsage | undefined;

    /** Tool inputs keyed by choice index; deltas append inside the JSON string. */
    const toolInput = new Map<
      number,
      { id: string; name: string; arguments: string }
    >();
    const closedToolInputs = new Set<string>();
    const emittedToolCalls = new Set<string>();

    /** Closes open text and reasoning blocks; repeated closes stay silent. */
    const closeText = () => {
      if (reasoningOpen) {
        controller.enqueue({ type: "reasoning-end", id: reasoningId });
        reasoningOpen = false;
      }
      if (textOpen) {
        controller.enqueue({ type: "text-end", id: textId });
        textOpen = false;
      }
    };

    /** Emits each tool call's closing events, then the terminal finish part. */
    const settle = () => {
      closeText();
      // Map values keep discovery order, matching the choice indices' first appearance.
      for (const parts of toolInput.values()) {
        if (!closedToolInputs.has(parts.id)) {
          controller.enqueue({ type: "tool-input-end", id: parts.id });
          closedToolInputs.add(parts.id);
        }
        if (!emittedToolCalls.has(parts.id)) {
          controller.enqueue({
            type: "tool-call",
            toolCallId: parts.id,
            toolName: parts.name,
            input: parts.arguments,
          });
          emittedToolCalls.add(parts.id);
        }
      }
      // Some Ollama models report finish_reason "stop" on the very chunk that
      // carries tool calls (or send no finish chunk at all). A step that called
      // tools always ends as tool-calls, so the host's agent loop feeds the
      // results back instead of treating the turn as answered.
      if (toolInput.size > 0) {
        controller.enqueue({
          type: "finish",
          usage: usage(chunkUsage),
          finishReason: { unified: "tool-calls", raw: finish?.raw },
        });
      } else {
        controller.enqueue({
          type: "finish",
          usage: usage(chunkUsage),
          finishReason: finishReason(finish?.raw),
        });
      }
      controller.close();
    };

    const handle = (chunk: OllamaStreamChunk) => {
      if (chunk.error) {
        const message =
          typeof chunk.error === "string"
            ? chunk.error
            : (chunk.error.message ?? "Ollama returned an error");
        throw new APICallError({
          message,
          url,
          requestBodyValues: body,
          data: JSON.stringify(chunk.error),
          isRetryable: false,
        });
      }
      if (call.includeRawChunks)
        controller.enqueue({ type: "raw", rawValue: chunk });
      if (chunk.usage) chunkUsage = chunk.usage;
      const choice = chunk.choices?.[0];
      if (choice?.finish_reason) finish = { raw: choice.finish_reason };
      for (const item of chunk.choices ?? []) {
        const delta = item.delta;
        if (!delta) continue;
        if (delta.reasoning) {
          if (!reasoningOpen) {
            reasoningOpen = true;
            controller.enqueue({ type: "reasoning-start", id: reasoningId });
          }
          controller.enqueue({
            type: "reasoning-delta",
            id: reasoningId,
            delta: delta.reasoning,
          });
        }
        if (delta.content) {
          if (reasoningOpen) {
            // Reasoning ends the moment text begins; blocks never overlap.
            controller.enqueue({ type: "reasoning-end", id: reasoningId });
            reasoningOpen = false;
          }
          if (!textOpen) {
            textOpen = true;
            controller.enqueue({ type: "text-start", id: textId });
          }
          controller.enqueue({
            type: "text-delta",
            id: textId,
            delta: delta.content,
          });
        }
        for (const part of delta.tool_calls ?? []) {
          const index = part.index ?? 0;
          const existing = toolInput.get(index);
          if (existing) {
            if (part.function?.arguments) {
              existing.arguments += part.function.arguments;
              controller.enqueue({
                type: "tool-input-delta",
                id: existing.id,
                delta: part.function.arguments,
              });
            }
            continue;
          }
          const id = part.id ?? generateId();
          const name = part.function?.name ?? "";
          toolInput.set(index, {
            id,
            name,
            arguments: part.function?.arguments ?? "",
          });
          controller.enqueue({ type: "tool-input-start", id, toolName: name });
          if (part.function?.arguments) {
            controller.enqueue({
              type: "tool-input-delta",
              id,
              delta: part.function.arguments,
            });
          }
        }
      }
      // A finish_reason close closes text ahead of any later usage-only chunk.
      if (finish) closeText();
    };

    void (async () => {
      const reader = response
        .body!.pipeThrough(new TextDecoderStream())
        .getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const line of value.split("\n")) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const payload = trimmed.slice("data:".length).trim();
            if (payload === "[DONE]") break;
            handle(JSON.parse(payload) as OllamaStreamChunk);
          }
        }
        settle();
      } catch (error) {
        controller.error(error);
      }
    })();

    return {
      stream,
      request: { body },
      response: { headers },
    };
  }

  async doGenerate(
    call: LanguageModelV4CallOptions,
  ): Promise<Awaited<ReturnType<LanguageModelV4["doGenerate"]>>> {
    return collectGeneration(await this.doStream(call), this.modelId);
  }
}
