// Purpose: Translates the AI SDK prompt into Ollama's OpenAI-compatible chat request format.
import type {
  JSONSchema7,
  LanguageModelV4CallOptions,
  LanguageModelV4FilePart,
  LanguageModelV4FunctionTool,
  LanguageModelV4Prompt,
  LanguageModelV4ToolCallPart,
  LanguageModelV4ToolResultOutput,
} from "@ai-sdk/provider";

export interface OllamaChatRequest {
  messages: OllamaChatMessage[];
  tools?: OllamaChatTool[];
  tool_choice?: "none" | "auto" | "required" | { type: "function" };
}

export interface OllamaChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | OllamaContentPart[];
  tool_calls?: OllamaToolCall[];
  tool_call_id?: string;
}

type OllamaContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface OllamaChatTool {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters: JSONSchema7;
  };
}

interface OllamaToolCall {
  type: "function";
  id: string;
  function: { name: string; arguments: string };
}

/** Renders a tool outcome as text; media placeholders name their type. */
function toolOutputText(output: LanguageModelV4ToolResultOutput): string {
  switch (output.type) {
    case "text":
    case "error-text":
      return output.value;
    case "json":
    case "error-json":
      return JSON.stringify(output.value);
    case "execution-denied":
      return `Execution denied${output.reason ? `: ${output.reason}` : ""}`;
    case "content":
      return output.value
        .map((entry) =>
          entry.type === "text" ? entry.text : `[${entry.type}]`,
        )
        .join("\n");
  }
}

/** Non-image files lose their bytes; Ollama accepts images as base64 or URL. */
function fileContent(part: LanguageModelV4FilePart): OllamaContentPart {
  if (!part.mediaType.startsWith("image/"))
    return { type: "text", text: `[attachment: ${part.mediaType}]` };
  if (part.data.type === "url")
    return {
      type: "image_url",
      image_url: { url: String(part.data.url) },
    };
  if (part.data.type !== "data")
    return { type: "text", text: `[attachment: ${part.mediaType}]` };
  return {
    type: "image_url",
    image_url: {
      url: `data:${part.mediaType};base64,${
        typeof part.data.data === "string"
          ? part.data.data
          : Buffer.from(part.data.data).toString("base64")
      }`,
    },
  };
}

function toolCallPart(part: LanguageModelV4ToolCallPart): OllamaToolCall {
  return {
    type: "function",
    id: part.toolCallId,
    function: {
      name: part.toolName,
      arguments:
        typeof part.input === "string"
          ? part.input
          : JSON.stringify(part.input),
    },
  };
}

/** Projects one AI SDK prompt onto the chat completions message list; order is preserved. */
export function convertPrompt(
  prompt: LanguageModelV4Prompt,
): OllamaChatMessage[] {
  const messages: OllamaChatMessage[] = prompt.flatMap(
    (message): OllamaChatMessage[] => {
      switch (message.role) {
        case "system": {
          return [{ role: "system", content: message.content }];
        }
        case "user": {
          const parts = message.content.map((part) =>
            part.type === "text"
              ? ({ type: "text", text: part.text } as OllamaContentPart)
              : fileContent(part),
          );
          return [
            {
              role: "user",
              // Text joins first; images ride the same content list.
              content: [
                {
                  type: "text",
                  text: parts
                    .flatMap((part) =>
                      part.type === "text" ? [part.text] : [],
                    )
                    .join("\n"),
                },
                ...parts.filter((part) => part.type === "image_url"),
              ],
            },
          ];
        }
        case "assistant": {
          const text = message.content
            .filter((part) => part.type === "text")
            .map((part) => (part.type === "text" ? part.text : ""))
            .join("\n")
            .trim();
          const toolCalls = message.content.filter(
            (part): part is LanguageModelV4ToolCallPart =>
              part.type === "tool-call" && !part.providerExecuted,
          );
          return [
            {
              role: "assistant",
              ...(text && { content: text }),
              ...(toolCalls.length > 0 && {
                tool_calls: toolCalls.map(toolCallPart),
              }),
              ...(toolCalls.length === 0 &&
                text === "" && {
                  content: "",
                }),
            },
          ];
        }
        case "tool": {
          return message.content
            .filter(
              (part): part is Extract<typeof part, { type: "tool-result" }> =>
                part.type === "tool-result",
            )
            .map((part) => ({
              role: "tool" as const,
              tool_call_id: part.toolCallId,
              content: toolOutputText(part.output),
            }));
        }
      }
    },
  );
  return messages;
}

/** Maps AI SDK tools; Ollama consumes the OpenAI function format over JSON Schema. */
export function convertTools(
  tools: LanguageModelV4FunctionTool[],
): OllamaChatTool[] {
  return tools
    .filter(
      (tool): tool is LanguageModelV4FunctionTool => tool.type === "function",
    )
    .map((tool) => ({
      type: "function" as const,
      function: {
        name: tool.name,
        ...(tool.description && { description: tool.description }),
        parameters: tool.inputSchema,
      },
    }));
}

/**
 * Maps the AI SDK tool choice onto the endpoint's string or named form.
 */
export function convertToolChoice(
  toolChoice: LanguageModelV4CallOptions["toolChoice"],
  tools: OllamaChatTool[],
):
  | "none"
  | "auto"
  | "required"
  | { type: "function"; function?: { name: string } }
  | undefined {
  if (!toolChoice || !tools || tools.length === 0) return undefined;
  switch (toolChoice.type) {
    case "none":
      return "none";
    case "auto":
      return "auto";
    case "required":
      return "required";
    case "tool":
      return {
        type: "function",
        function: { name: toolChoice.toolName },
      };
  }
}
