import { NextResponse } from "next/server";
import { getSettings, updateSettings } from "@/lib/localDb";
import { applyOutboundProxyEnv } from "@/lib/network/outboundProxy";
import { resetComboRotation } from "open-sse/services/combo.js";
import bcrypt from "bcryptjs";
import { verifyDashboardPassword, getPasswordState } from "@/lib/auth/dashboardSession";
import { isLoginDisableAllowed, isLoginRequired } from "@/lib/auth/accessGuard";
import { getEnv } from "@/lib/platform/runtime.js";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const SETTINGS_RESPONSE_HEADERS = {
  "Cache-Control": "no-store"
};

// Secrets must never be mass-assigned from request body (CWE-915)
const PROTECTED_SETTING_KEYS = ["password", "mitmSudoEncrypted"];
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 256;

export async function GET() {
  try {
    const settings = await getSettings();
    const { password, oidcClientSecret, ...safeSettings } = settings;
    safeSettings.oidcConfigured = !!(safeSettings.oidcIssuerUrl && safeSettings.oidcClientId && oidcClientSecret);
    
    const enableRequestLogs = process.env.ENABLE_REQUEST_LOGS === "true";
    const enableTranslator = process.env.ENABLE_TRANSLATOR === "true";
    
    return NextResponse.json({ 
      ...safeSettings, 
      enableRequestLogs,
      enableTranslator,
      hasPassword: !!password,
      // "custom" | "initial" | "unset". The form asks for the current password
      // in both "custom" and "initial" (the INITIAL_PASSWORD secret).
      passwordState: await getPasswordState()
    }, { headers: SETTINGS_RESPONSE_HEADERS });
  } catch (error) {
    console.log("Error getting settings:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

const MAX_PROMPT_CONFIG_BYTES = 1024 * 1024;

function validatePromptConfig(config) {
  if (!Array.isArray(config?.presets) || typeof config.active !== "string") return "Invalid prompt presets";
  if (Buffer.byteLength(JSON.stringify(config)) > MAX_PROMPT_CONFIG_BYTES) return "Prompt presets exceed 1 MB";

  const names = new Set();
  const hasText = value => typeof value === "string" && value.trim();
  for (const preset of config.presets) {
    if (!hasText(preset?.name) || preset.name !== preset.name.trim()) return "Enter a preset name";
    const key = preset.name.toLowerCase();
    if (names.has(key)) return "Preset names must be unique";
    names.add(key);
    if (typeof preset.system !== "string" || !Array.isArray(preset.pairs)) return "Invalid prompt preset";
    if (preset.pairs.some(pair => !hasText(pair?.user) || !hasText(pair?.assistant))) {
      return "Complete both messages in each pair";
    }
  }
  if (config.presets.length ? !config.presets.some(p => p.name === config.active) : config.active !== "") {
    return "Invalid active preset";
  }
  return null;
}

export async function PATCH(request) {
  try {
    const body = await request.json();
    if (body.customPromptConfig !== undefined) {
      const error = validatePromptConfig(body.customPromptConfig);
      if (error) return NextResponse.json({ error }, { status: 400 });
      const { active, presets } = body.customPromptConfig;
      body.customPromptConfig = {
        active,
        presets: presets.map(({ name, system, pairs }) => ({
          name, system, pairs: pairs.map(({ user, assistant }) => ({ user, assistant })),
        })),
      };
    }
    if ((body.customPromptEnabled !== undefined && typeof body.customPromptEnabled !== "boolean") ||
        (body.customPrompt !== undefined && typeof body.customPrompt !== "string")) {
      return NextResponse.json({ error: "Invalid custom prompt settings" }, { status: 400 });
    }

    // Strip protected secrets before any internal handling sets them
    for (const key of PROTECTED_SETTING_KEYS) delete body[key];

    // Turning the login off exposes the dashboard to the whole internet. It is
    // only possible when the operator opted in (ALLOW_DISABLE_LOGIN=true), e.g.
    // because the Worker sits behind Cloudflare Access.
    if (body.requireLogin === false && !isLoginDisableAllowed()) {
      return NextResponse.json(
        { error: "Disabling the login is not allowed on this deployment. Set ALLOW_DISABLE_LOGIN=true only when the Worker is protected by Cloudflare Access." },
        { status: 403 }
      );
    }

    // Password change: always re-authenticate with the current password
    // (the stored one, or INITIAL_PASSWORD when none was set yet).
    if (body.newPassword !== undefined) {
      if (typeof body.newPassword !== "string" || body.newPassword.length < MIN_PASSWORD_LENGTH || body.newPassword.length > MAX_PASSWORD_LENGTH) {
        return NextResponse.json({ error: `Password must be ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} characters long` }, { status: 400 });
      }
      if ((await getPasswordState()) !== "unset") {
        if (!body.currentPassword) {
          return NextResponse.json({ error: "Current password required" }, { status: 400 });
        }
        if (!(await verifyDashboardPassword(body.currentPassword))) {
          // 403, not 401: the dashboard treats a 401 as an expired session and
          // sends the user to the sign-in page, which hid this message.
          return NextResponse.json({ error: "Invalid current password", code: "invalid_password" }, { status: 403 });
        }
      }
      const salt = await bcrypt.genSalt(10);
      body.password = await bcrypt.hash(body.newPassword, salt);
    }
    delete body.newPassword;
    delete body.currentPassword;

    if (Object.prototype.hasOwnProperty.call(body, "oidcClientSecret")) {
      if (!body.oidcClientSecret || !String(body.oidcClientSecret).trim()) {
        delete body.oidcClientSecret;
      }
    }

    const settings = await updateSettings(body);

    // Apply outbound proxy settings immediately (no restart required)
    if (
      Object.prototype.hasOwnProperty.call(body, "outboundProxyEnabled") ||
      Object.prototype.hasOwnProperty.call(body, "outboundProxyUrl") ||
      Object.prototype.hasOwnProperty.call(body, "outboundNoProxy")
    ) {
      applyOutboundProxyEnv(settings);
    }

    // Invalidate combo rotation state when strategy settings change
    if (
      Object.prototype.hasOwnProperty.call(body, "comboStrategy") ||
      Object.prototype.hasOwnProperty.call(body, "comboStickyRoundRobinLimit") ||
      Object.prototype.hasOwnProperty.call(body, "comboStrategies")
    ) {
      resetComboRotation();
    }

    // Quota auto-ping needs no reconfiguration here: the Durable Object alarm
    // (src/lib/platform/jobs.js) re-reads the settings on every tick.

    const { password, oidcClientSecret, ...safeSettings } = settings;
    safeSettings.oidcConfigured = !!(safeSettings.oidcIssuerUrl && safeSettings.oidcClientId && oidcClientSecret);
    safeSettings.requireLogin = await isLoginRequired();
    safeSettings.canDisableLogin = isLoginDisableAllowed();
    safeSettings.hasPassword = !!password;
    safeSettings.passwordState = await getPasswordState();
    return NextResponse.json(safeSettings, { headers: SETTINGS_RESPONSE_HEADERS });
  } catch (error) {
    console.log("Error updating settings:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
