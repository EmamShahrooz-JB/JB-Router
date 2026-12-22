import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  getGoogleAiPlanClient,
  GoogleAiPlanNotConfiguredError,
  isGoogleAiPlanConfigured,
} from "../../open-sse/providers/googleAiPlanClient.js";

const KEY = "__JB_ROUTER_RUNTIME__";

afterEach(() => {
  delete globalThis[KEY];
  delete process.env.GOOGLE_AI_PLAN_CLIENT_ID;
  delete process.env.GOOGLE_AI_PLAN_CLIENT_SECRET;
});

describe("Google AI plan client configuration", () => {
  it("is not configured by default and says which secrets to set", () => {
    expect(isGoogleAiPlanConfigured()).toBe(false);
    expect(() => getGoogleAiPlanClient()).toThrow(GoogleAiPlanNotConfiguredError);
    try {
      getGoogleAiPlanClient();
    } catch (error) {
      expect(error.status).toBe(501);
      expect(error.message).toContain("GOOGLE_AI_PLAN_CLIENT_ID");
      expect(error.message).toContain("GOOGLE_AI_PLAN_CLIENT_SECRET");
    }
  });

  it("needs both values", () => {
    globalThis[KEY] = { env: { GOOGLE_AI_PLAN_CLIENT_ID: "id.apps.googleusercontent.com" } };
    expect(isGoogleAiPlanConfigured()).toBe(false);
  });

  it("reads the Worker environment on every call", () => {
    globalThis[KEY] = { env: { GOOGLE_AI_PLAN_CLIENT_ID: " id-1 ", GOOGLE_AI_PLAN_CLIENT_SECRET: "secret-1" } };
    expect(getGoogleAiPlanClient()).toEqual({ clientId: "id-1", clientSecret: "secret-1" });
    globalThis[KEY] = { env: { GOOGLE_AI_PLAN_CLIENT_ID: "id-2", GOOGLE_AI_PLAN_CLIENT_SECRET: "secret-2" } };
    expect(getGoogleAiPlanClient().clientId).toBe("id-2");
  });

  it("keeps the client out of the provider registry source", () => {
    const source = readFileSync(new URL("../../open-sse/providers/registry/google-ai-plan.js", import.meta.url), "utf8");
    expect(source).not.toMatch(/apps\.googleusercontent\.com/);
    expect(source).not.toMatch(/GOCSPX-/);
  });
});
