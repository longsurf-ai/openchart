// Purpose: Declares native provider activation, permission preference, and default selection.
import {
  ANTIGRAVITY,
  CLAUDE_CODE,
  CODEX,
  GROK,
  MODEL_PROVIDER_IDS,
  OLLAMA,
} from "@openchart/models/model-tiers";
import { PROVIDER_PERMISSION_MODES } from "@openchart/models/provider-permission";
import { Config, Effect, Schema } from "effect";
import { AgentPromptModel } from "@openchart/server/agent/contracts/agent-prompt-input";

/** Native provider IDs accepted by setup actions and configuration. */
export const NativeProviderID = Schema.Literals(MODEL_PROVIDER_IDS);

/** Default origin of a host-local Ollama daemon. */
export const DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434";

const BaseUrl = Schema.String.check(
  Schema.isPattern(/^https?:\/\/\S+$/, { description: "http(s) URL" }),
);

const NativeProviderSettings = Schema.Struct({
  enabled: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(true)),
  ),
});

/** Ollama settings add the daemon origin; the CLI providers keep their own hosts. */
export const OllamaProviderSettings = Schema.Struct({
  enabled: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(true)),
  ),
  /** Omitted means the binding's default origin. */
  baseUrl: Schema.optionalKey(BaseUrl),
});

/** Public model configuration; native agents keep their own authentication. */
export const ModelsSettings = Schema.Struct({
  /** Cross-provider policy captured at the start of each native request. */
  permissionMode: Schema.Literals(PROVIDER_PERMISSION_MODES).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("full-access")),
  ),
  providers: Schema.Struct({
    [CODEX]: NativeProviderSettings.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed({})),
    ),
    [CLAUDE_CODE]: NativeProviderSettings.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed({})),
    ),
    [ANTIGRAVITY]: NativeProviderSettings.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed({})),
    ),
    [GROK]: NativeProviderSettings.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed({})),
    ),
    [OLLAMA]: OllamaProviderSettings.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed({})),
    ),
  }).pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  defaultModel: Schema.optionalKey(AgentPromptModel),
});

/** Reads the domain schema from the current native ConfigProvider. */
export const config = Config.schema(
  Schema.Struct({
    models: ModelsSettings.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed({})),
    ),
  }),
).pipe(Config.map((value) => value.models));
