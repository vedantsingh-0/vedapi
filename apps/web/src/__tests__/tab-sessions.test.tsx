import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { AuthContext } from "@/auth/useAuth";
import type { PortalRole } from "@/auth/roles";
import LoginPage from "@/pages/LoginPage";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { readiness } from "@/workspace/visit-settings";

function storage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
describe("Independent tab sessions", () => {
  it.each(["PATIENT", "PHYSIOTHERAPIST"])(
    "keeps %s signed in through another tab's login, refresh and logout",
    async (first) => {
      const second = first === "PATIENT" ? "PHYSIOTHERAPIST" : "PATIENT";
      const shared = storage();
      shared.setItem("physioflow_refresh_token", "old-browser-session");
      vi.stubGlobal("localStorage", shared);
      const firstTab = storage();
      const secondTab = storage();
      const fetch = vi.fn(async (_path: string, init: RequestInit) => {
        expect(init.body).toBe("{}");
        expect(init.credentials).toBe("same-origin");
        const sessionId = _path.split("/")[4];
        return Response.json({
          accessToken: "access-" + sessionId,
          sessionId,
        });
      });
      vi.stubGlobal("fetch", fetch);
      async function open(tab: ReturnType<typeof storage>, path = "/login") {
        vi.resetModules();
        vi.stubGlobal("window", {
          location: { pathname: path },
          localStorage: shared,
        });
        vi.stubGlobal("sessionStorage", tab);
        return import("@/api/client");
      }
      const a = await open(firstTab);
      expect(a.hasStoredSession()).toBe(false);
      expect(shared.getItem("physioflow_refresh_token")).toBeNull();
      a.setTokens("first-access", first);
      const b = await open(secondTab);
      expect(b.hasStoredSession()).toBe(false);
      b.setTokens("second-access", second);
      const reload1 = await open(firstTab);
      expect(reload1.storedSessionId()).toBe(first);
      expect(await reload1.refreshAccessToken()).toBe(true);
      const reload2 = await open(secondTab);
      expect(reload2.storedSessionId()).toBe(second);
      expect(await reload2.refreshAccessToken()).toBe(true);
      reload2.clearTokens();
      expect(reload2.hasStoredSession()).toBe(false);
      const again = await open(firstTab);
      expect(again.storedSessionId()).toBe(first);
      const staff = await open(firstTab, "/staff");
      expect(staff.hasStoredSession()).toBe(false);
      staff.setTokens("staff-access", "staff-session");
      expect((await open(firstTab, "/visits")).storedSessionId()).toBe(first);
      expect((await open(storage(), "/dashboard")).hasStoredSession()).toBe(
        false,
      );
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );

  it.each(["PATIENT", "PHYSIOTHERAPIST"] as const)(
    "doesn't silently redirect %s to the wrong dashboard",
    (current) => {
      const requested: PortalRole =
        current === "PATIENT" ? "PHYSIOTHERAPIST" : "PATIENT";
      const url = "/login?role=" + requested.toLowerCase();
      const auth = {
        user: {
          id: "one",
          role: current,
          name: "Test",
          email: "one@example.test",
          accountStatus: "ACTIVE",
          clinicId: null,
        },
        loading: false,
        error: null,
        staffLogin: vi.fn(),
        loginWithOtp: vi.fn(),
        logout: vi.fn(),
        refreshUser: vi.fn(),
        registerPatient: vi.fn(),
      };
      for (const page of [
        <LoginPage />,
        <ProtectedRoute role={requested}>Private contents</ProtectedRoute>,
      ]) {
        const markup = renderToStaticMarkup(
          <MemoryRouter initialEntries={[url]}>
            <AuthContext.Provider value={auth}>{page}</AuthContext.Provider>
          </MemoryRouter>,
        );
        expect(markup).toContain(url);
        expect(markup).toContain('target="_blank"');
        expect(markup).toContain("noopener");
        expect(markup).not.toContain("Private contents");
      }
    },
  );
});
it("distinguishes weekly availability from an enabled home visit setup", () => {
  const setup = {
    catalog: [{ id: "back", name: "Back pain care" }],
    selected: [],
    areas: [],
  };
  expect(readiness(setup, true).missing).toEqual([
    "treatments",
    "service areas",
  ]);
  const enabled = {
    ...setup,
    selected: [{ id: "s", serviceId: "back", isActive: true }],
    areas: [{ id: "n", name: "Varanasi: Nagwa", isActive: true }],
  };
  expect(readiness(enabled, false).missing).toEqual(["weekly hours"]);
  expect(readiness(enabled, true).missing).toEqual([]);
  expect(
    readiness(
      { ...enabled, areas: [{ ...enabled.areas[0], isActive: false }] },
      true,
    ).missing,
  ).toEqual(["service areas"]);
});
