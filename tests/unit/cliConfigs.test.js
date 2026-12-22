import { describe, it, expect } from "vitest";
import { buildContext, buildToolConfigs, listTools, KEY_PLACEHOLDER, MODEL_PLACEHOLDER, PROVIDER_KEY } from "../../web/lib/cliConfigs.js";

describe("CLI tool configuration builders", () => {
  it("builds the OpenAI-compatible base URL from the Worker origin", () => {
    const ctx = buildContext({ origin: "https://router.example.workers.dev/", apiKey: " sk-1 ", model: "cc/claude" });
    expect(ctx.baseUrl).toBe("https://router.example.workers.dev/v1");
    expect(ctx.apiKey).toBe("sk-1");
    expect(ctx.model).toBe("cc/claude");
  });

  it("falls back to placeholders instead of leaking empty values", () => {
    const ctx = buildContext({ origin: "https://r.example" });
    expect(ctx.apiKey).toBe(KEY_PLACEHOLDER);
    expect(ctx.model).toBe(MODEL_PLACEHOLDER);
  });

  it("produces a Claude Code settings file that points at this router", () => {
    const [file] = buildToolConfigs("claude", { origin: "https://r.example", apiKey: "sk-1", model: "cc/claude" });
    const json = JSON.parse(file.content);
    expect(json.env.ANTHROPIC_BASE_URL).toBe("https://r.example/v1");
    expect(json.env.ANTHROPIC_AUTH_TOKEN).toBe("sk-1");
  });

  it("every listed tool renders without upstream branding", () => {
    for (const tool of listTools()) {
      for (const file of buildToolConfigs(tool.id, { origin: "https://r.example", apiKey: "sk-1", model: "p/m" })) {
        expect(typeof file.content).toBe("string");
        expect(file.content).not.toMatch(/9router/i);
        expect(file.content).not.toContain("localhost");
      }
    }
    expect(PROVIDER_KEY).toBe("jb-router");
  });
});
