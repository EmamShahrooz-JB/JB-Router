import { describe, it, expect, beforeEach } from "vitest";
import { installRuntime } from "@/lib/platform/runtime.js";
import { __resetAdapterForTests } from "@/lib/db/driver.js";
import { verifyDashboardPassword } from "@/lib/auth/dashboardSession";
import { GET, PATCH } from "@/app/api/settings/route.js";
import { createFakeStorage } from "../helpers/fakeDurableStorage.js";

const INITIAL = "initial-deploy-password";
const patch = (body) =>
  PATCH(new Request("https://router.test/api/settings", { method: "PATCH", headers: { "content-type": "application/json", "x-jb-client-ip": "198.51.100.20" }, body: JSON.stringify(body) }));
const state = async () => {
  const data = await (await GET()).json();
  return { hasPassword: data.hasPassword, passwordState: data.passwordState };
};

describe("changing the dashboard password", () => {
  beforeEach(() => {
    __resetAdapterForTests();
    installRuntime({ storage: createFakeStorage(), env: { INITIAL_PASSWORD: INITIAL }, waitUntil: () => {} });
  });

  it("tells the form that a current password is needed while the initial password is in effect", async () => {
    // hasPassword alone is false here; a form that relied on it hid the field
    // and every change was refused with "Current password required".
    expect(await state()).toEqual({ hasPassword: false, passwordState: "initial" });
  });

  it("requires the initial password, then switches to the new one", async () => {
    const missing = await patch({ newPassword: "a-new-password-1" });
    expect(missing.status).toBe(400);
    expect((await missing.json()).error).toBe("Current password required");
    const wrong = await patch({ currentPassword: "not-the-password", newPassword: "a-new-password-1" });
    // Not 401: the dashboard reads 401 as "session expired" and leaves the page.
    expect(wrong.status).toBe(403);
    expect(await wrong.json()).toEqual({ error: "Invalid current password", code: "invalid_password" });
    expect((await patch({ currentPassword: INITIAL, newPassword: "short" })).status).toBe(400);
    expect(await state()).toEqual({ hasPassword: false, passwordState: "initial" });

    const changed = await patch({ currentPassword: INITIAL, newPassword: "a-new-password-1" });
    expect(changed.status).toBe(200);
    const body = await changed.json();
    expect(body).toMatchObject({ hasPassword: true, passwordState: "custom" });
    expect(JSON.stringify(body)).not.toContain("a-new-password-1");
    expect(body.password).toBeUndefined();

    expect(await verifyDashboardPassword("a-new-password-1")).toBe(true);
    expect(await verifyDashboardPassword(INITIAL)).toBe(false);
    // The next change needs the new password, not the initial one.
    expect((await patch({ currentPassword: INITIAL, newPassword: "another-password-2" })).status).toBe(403);
    expect((await patch({ currentPassword: "a-new-password-1", newPassword: "another-password-2" })).status).toBe(200);
  });

  it("reports that no password is configured when the secret is missing", async () => {
    __resetAdapterForTests();
    installRuntime({ storage: createFakeStorage(), env: {}, waitUntil: () => {} });
    expect(await state()).toEqual({ hasPassword: false, passwordState: "unset" });
  });
});
