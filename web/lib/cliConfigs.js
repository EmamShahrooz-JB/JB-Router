/**
 * Config generators for coding tools.
 *
 * Upstream 9Router writes these files straight to the user's disk, which a
 * Worker cannot do. JB-Router generates the same content and lets the user copy
 * or download it. Every builder is a pure function of
 * { baseUrl, apiKey, model, models, subagentModel, modelMap } so it is easy to test.
 */
import { CLI_TOOLS } from "@/shared/constants/cliTools";

export const PROVIDER_KEY = "jb-router";
export const PROVIDER_LABEL = "JB-Router";
const TOML_KEY = "jbrouter"; // TOML bare keys cannot contain every character; keep it simple.
export const KEY_PLACEHOLDER = "<YOUR_JB_ROUTER_API_KEY>";
export const MODEL_PLACEHOLDER = "provider/model-id";

const json = (value) => JSON.stringify(value, null, 2);
const stripV1 = (url) => (url.endsWith("/v1") ? url.slice(0, -3) : url);

/** Tools that need something on the router host itself; they cannot work on Workers. */
export const UNAVAILABLE_TOOLS = {
  devin: "The Devin CLI provider starts a local `devin` binary next to the router. A Cloudflare Worker cannot start processes, so this provider is not available in JB-Router.",
};

/** What each tool lets you pick. */
const FIELDS = {
  claude: { modelMap: true },
  codex: { model: true, subagent: true },
  opencode: { models: true, subagent: true },
  copilot: { models: true },
  cowork: { models: true },
  droid: { models: true },
  pi: { models: true },
  omp: {},
  opendesign: {},
};
export function getToolFields(toolId) {
  return FIELDS[toolId] || { model: true };
}

function fill(template, ctx) {
  return String(template || "")
    .replaceAll("{{baseUrl}}", ctx.baseUrl)
    .replaceAll("{{apiKey}}", ctx.apiKey)
    .replaceAll("{{model}}", ctx.model);
}

const builders = {
  claude({ baseUrl, apiKey, modelMap }) {
    const tool = CLI_TOOLS.claude;
    const env = { ANTHROPIC_BASE_URL: baseUrl, ANTHROPIC_AUTH_TOKEN: apiKey };
    for (const m of tool.defaultModels || []) {
      const target = modelMap?.[m.alias];
      if (target && m.envKey) env[m.envKey] = target;
    }
    const exports = Object.entries(env).map(([k, v]) => `export ${k}="${v}"`).join("\n");
    return [
      { filename: "~/.claude/settings.json", language: "json", content: json({ hasCompletedOnboarding: true, env }) },
      { filename: "Shell (one-off session)", language: "bash", content: `${exports}\nclaude` },
    ];
  },

  codex({ baseUrl, apiKey, model, subagentModel }) {
    return [{
      filename: "~/.codex/config.toml",
      language: "toml",
      content: `# ${PROVIDER_LABEL} configuration for Codex CLI
model = "${model}"
model_provider = "${TOML_KEY}"

[model_providers.${TOML_KEY}]
name = "${PROVIDER_LABEL}"
base_url = "${baseUrl}"
wire_api = "responses"

[model_providers.${TOML_KEY}.http_headers]
Authorization = "Bearer ${apiKey}"

[agents]
default_subagent_model = "${subagentModel || model}"
`,
    }];
  },

  opencode({ baseUrl, apiKey, models, model, subagentModel }) {
    const list = models.length ? models : [model];
    const active = list[0];
    const modelsObj = {};
    for (const m of list) modelsObj[m] = { name: m, modalities: { input: ["text", "image"], output: ["text"] } };
    return [{
      filename: "~/.config/opencode/opencode.json",
      language: "json",
      content: json({
        provider: {
          [PROVIDER_KEY]: { npm: "@ai-sdk/openai-compatible", options: { baseURL: baseUrl, apiKey }, models: modelsObj },
        },
        model: `${PROVIDER_KEY}/${active}`,
        agent: {
          explorer: {
            description: "Fast explorer subagent for codebase exploration",
            mode: "subagent",
            model: `${PROVIDER_KEY}/${subagentModel || active}`,
          },
        },
      }),
    }];
  },

  openclaw({ baseUrl, apiKey, model }) {
    return [{
      filename: "~/.openclaw/openclaw.json",
      language: "json",
      content: json({
        agents: { defaults: { model: { primary: `${PROVIDER_KEY}/${model}` } } },
        models: {
          providers: {
            [PROVIDER_KEY]: { baseUrl, apiKey, api: "openai-completions", models: [{ id: model, name: model.split("/").pop() }] },
          },
        },
      }),
    }];
  },

  cline({ baseUrl, apiKey, model }) {
    return [
      {
        filename: "~/.cline/data/globalState.json",
        language: "json",
        content: json({
          actModeApiProvider: "openai",
          planModeApiProvider: "openai",
          openAiBaseUrl: stripV1(baseUrl),
          openAiModelId: model,
          planModeOpenAiModelId: model,
        }),
      },
      { filename: "~/.cline/data/secrets.json", language: "json", content: json({ openAiApiKey: apiKey }) },
    ];
  },

  kilo({ baseUrl, apiKey, model }) {
    return [{
      filename: "~/.local/share/kilo/auth.json",
      language: "json",
      content: json({ "openai-compatible": { type: "api-key", apiKey, baseUrl, model } }),
    }];
  },

  copilot({ baseUrl, apiKey, models, model }) {
    const list = models.length ? models : [model];
    return [{
      filename: "VS Code → User/chatLanguageModels.json",
      language: "json",
      hint: "macOS: ~/Library/Application Support/Code/User/ · Linux: ~/.config/Code/User/ · Windows: %APPDATA%\\Code\\User\\",
      content: json([{
        name: PROVIDER_LABEL,
        vendor: "azure",
        apiKey,
        models: list.map((id) => ({
          id,
          name: id,
          url: `${baseUrl}/chat/completions#models.ai.azure.com`,
          toolCalling: true,
          vision: false,
          maxInputTokens: 128000,
          maxOutputTokens: 16000,
        })),
      }]),
    }];
  },

  cowork({ baseUrl, apiKey, models, model }) {
    const list = models.length ? models : [model];
    return [{
      filename: "Claude-3p/configLibrary/<appliedId>.json",
      language: "json",
      hint: "macOS: ~/Library/Application Support/Claude-3p/configLibrary/",
      content: json({
        inferenceProvider: "gateway",
        inferenceGatewayBaseUrl: baseUrl,
        inferenceGatewayApiKey: apiKey,
        inferenceModels: list.map((name) => ({ name })),
      }),
    }];
  },

  droid({ baseUrl, apiKey, models, model }) {
    const list = models.length ? models : [model];
    return [{
      filename: "~/.factory/settings.json",
      language: "json",
      hint: "Windows: %USERPROFILE%\\.factory\\settings.json",
      content: json({
        customModels: list.map((m, i) => ({
          model: m,
          id: `custom:${PROVIDER_LABEL}-${i}`,
          index: i,
          baseUrl,
          apiKey,
          displayName: m,
          maxOutputTokens: 131072,
          noImageSupport: false,
          provider: "openai",
        })),
      }),
    }];
  },

  hermes({ baseUrl, apiKey, model, subagentModel }) {
    let yaml = `model:\n  default: "${model}"\n  provider: "custom"\n  base_url: "${baseUrl}"\n  api_key: \${OPENAI_API_KEY}\n`;
    if (subagentModel) {
      yaml += `delegation:\n  model: "${subagentModel}"\n  provider: "custom"\n  base_url: "${baseUrl}"\n  api_key: \${OPENAI_API_KEY}\n`;
    }
    return [
      { filename: "~/.hermes/config.yaml", language: "yaml", content: yaml },
      { filename: "~/.hermes/.env", language: "bash", content: `OPENAI_API_KEY=${apiKey}\n` },
    ];
  },

  "deepseek-tui"({ baseUrl, apiKey, model }) {
    return [{
      filename: "~/.deepseek/config.toml",
      language: "toml",
      content: `[providers.openai]\nbase_url = "${baseUrl}"\napi_key = "${apiKey}"\nmodel = "${model}"\n`,
    }];
  },

  jcode({ baseUrl, apiKey, model }) {
    return [
      {
        filename: "~/.jcode/config.toml",
        language: "toml",
        content: `[providers.${TOML_KEY}]
type = "openai-compatible"
base_url = "${baseUrl}"
auth = "bearer"
api_key_env = "JCODE_JBROUTER_API_KEY"
env_file = "provider-${TOML_KEY}.env"
default_model = "${model}"
requires_api_key = true

[[providers.${TOML_KEY}.models]]
id = "${model}"
`,
      },
      { filename: `~/.config/jcode/provider-${TOML_KEY}.env`, language: "bash", content: `JCODE_JBROUTER_API_KEY="${apiKey}"\n` },
    ];
  },

  "grok-build"({ baseUrl, apiKey, model }) {
    return [{
      filename: "~/.grok/config.toml",
      language: "toml",
      content: `[models]
default = "${TOML_KEY}"

[model.${TOML_KEY}]
model = "${model}"
base_url = "${baseUrl}"
name = "${PROVIDER_LABEL}"
description = "Routed via the ${PROVIDER_LABEL} gateway"
api_backend = "chat_completions"
api_key = "${apiKey}"
context_window = 200000
`,
    }];
  },

  pi({ baseUrl, apiKey, models, model }) {
    const list = models.length ? models : [model];
    return [{
      filename: "~/.pi/agent/models.json",
      language: "json",
      content: json({
        providers: {
          [PROVIDER_KEY]: {
            baseUrl,
            apiKey,
            api: "openai-completions",
            models: list.map((id) => ({ id, name: id, input: ["text", "image"], contextWindow: 200000, maxTokens: 32000 })),
          },
        },
      }),
    }];
  },

  omp({ baseUrl, apiKey }) {
    return [{
      filename: "~/.omp/agent/models.yml",
      language: "yaml",
      content: `providers:\n  ${PROVIDER_KEY}:\n    baseUrl: ${baseUrl}\n    apiKey: ${apiKey}\n    api: openai-completions\n    authHeader: true\n    disableStrictTools: true\n    discovery:\n      type: proxy\n`,
    }];
  },

  crush({ baseUrl, apiKey, model }) {
    return [{
      filename: "~/.config/crush/crush.json",
      language: "json",
      content: json({
        providers: {
          [PROVIDER_KEY]: { type: "openai-compat", base_url: baseUrl, api_key: apiKey, models: [{ id: model, name: model, context_window: 128000 }] },
        },
      }),
    }];
  },

  forge({ baseUrl, apiKey, model }) {
    return [{ filename: "~/.forge/config.toml", language: "toml", content: `[openai]\napi_key = "${apiKey}"\nbase_url = "${baseUrl}"\nmodel = "${model}"\n` }];
  },

  smelt({ baseUrl, apiKey, model }) {
    return [{ filename: "~/.smelt/config.json", language: "json", content: json({ baseUrl, apiKey, model }) }];
  },

  codewhale({ baseUrl, apiKey, model }) {
    return [{ filename: "~/.codewhale/config.toml", language: "toml", content: `[openai]\nbase_url = "${baseUrl}"\napi_key = "${apiKey}"\nmodel = "${model}"\n` }];
  },
};

/** Normalises user input into the context every builder receives. */
export function buildContext({ origin, apiKey, model, models, subagentModel, modelMap } = {}) {
  const root = String(origin || "").replace(/\/+$/, "");
  const list = (models || []).map((m) => String(m).trim()).filter(Boolean);
  return {
    baseUrl: `${root}/v1`,
    apiKey: (apiKey || "").trim() || KEY_PLACEHOLDER,
    model: (model || "").trim() || list[0] || MODEL_PLACEHOLDER,
    models: list,
    subagentModel: (subagentModel || "").trim(),
    modelMap: modelMap || {},
  };
}

/** Returns [{ filename, language, content, hint? }] for a tool. */
export function buildToolConfigs(toolId, input) {
  const tool = CLI_TOOLS[toolId];
  if (!tool || UNAVAILABLE_TOOLS[toolId]) return [];
  const ctx = buildContext(input);
  if (builders[toolId]) return builders[toolId](ctx);
  if (tool.codeBlock?.code) {
    return [{ filename: tool.codeBlock.language === "bash" ? "Shell" : "Configuration", language: tool.codeBlock.language || "text", content: fill(tool.codeBlock.code, ctx) }];
  }
  return [];
}

/** Guide steps with placeholders resolved and upstream branding replaced. */
export function buildToolGuide(toolId, input) {
  const tool = CLI_TOOLS[toolId];
  if (!tool) return { steps: [], notes: [] };
  const ctx = buildContext(input);
  const steps = (tool.guideSteps || [])
    .filter((s) => s.type !== "apiKeySelector" && s.type !== "modelSelector")
    .map((s) => ({ title: fill(s.title, ctx), desc: s.desc ? fill(s.desc, ctx) : "", value: s.value ? fill(s.value, ctx) : "", docsUrl: s.docsUrl || "" }));
  const notes = (tool.notes || [])
    // "cloudCheck" warns that a local endpoint is unreachable; a Worker URL is always public.
    .filter((n) => n.type !== "cloudCheck")
    .map((n) => ({ type: n.type, text: fill(n.text, ctx) }));
  return { steps, notes };
}

export function listTools() {
  return Object.entries(CLI_TOOLS).map(([id, tool]) => ({
    id,
    name: tool.name,
    image: tool.image,
    icon: tool.icon,
    color: tool.color,
    description: fill(tool.description, { baseUrl: "", apiKey: "", model: "" }),
    kind: UNAVAILABLE_TOOLS[id] ? "unavailable" : builders[id] ? "config" : "guide",
  }));
}
