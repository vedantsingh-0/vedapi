import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { combine, patientAPI } from "@/patient/gateway";
import { Overview } from "@/patient/Portal";
import { canCancel, divide, stepOf, dateOf } from "@/patient/model";
import { isRunningLate } from "@/visits/useRunningLate";
import { Detail, Status, VisitRows } from "@/patient/Visits";
import { dashboardFor, signInRole } from "@/auth/roles";
import { callTime, halfHours, visitPrice, clinicPrice } from "@/intro/api";
import { distance, formatDistance } from "@/tracking/api";
import { minutesFor, clinicText } from "@/visits/api";
import { AddressForm, CoverageNotice } from "@/visits/BookingForm";
import { DocumentFields } from "@/auth/Documents";
import { SignIn } from "@/auth/SignIn";
import { clearTokens, refreshAccessToken, setTokens } from "@/api/client";

const booking = {
  id: "a",
  scheduledStart: "2026-12-31T20:30:00Z",
  durationMinutes: 45,
  visitType: "HOME_VISIT",
  service: { id: "one", name: "Knee visit" },
  physiotherapist: { id: "doctor", displayName: "Example provider" },
  patientAddress: null,
  status: "CONFIRMED",
};
const home = { bookingId: "a", status: "ON_THE_WAY", booking };
const clinic = {
  ...booking,
  visitType: "CLINIC_VISIT",
  id: "b",
  scheduledStart: "2026-12-31T18:00:00Z",
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe("Patient dashboard", () => {
  it("shows the holiday instead of a false confirmation or delay, then shows the replacement", () => {
    const visit = { ...home, status:"ACCEPTED", holiday:true };
    const html = renderToStaticMarkup(<Status visit={visit}/>);
    expect(html).toContain("On holiday");
    expect(html).not.toContain("Running late");
    expect(html).not.toContain("Confirmed");
    const updated = { ...visit, holiday:false, status:"ASSIGNED", booking:{ ...booking,
      physiotherapist:{id:"replacement",displayName:"New provider"} } };
    const replacement = renderToStaticMarkup(<VisitRows visits={[updated]} open={vi.fn()} empty="None" />);
    expect(replacement).toContain("New provider");
    expect(replacement).toContain("Awaiting confirmation");
    expect(replacement).not.toContain("On holiday");
  });
  it("offers Rebook for completed visits and other closed past visits, not active visits or notes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-02T00:00:00Z"));
    const rows = (status: string, notes = false) => renderToStaticMarkup(
      <VisitRows visits={[{ ...home, status }]} open={vi.fn()} rebook={vi.fn()} empty="None" notes={notes} />,
    );
    expect(rows("COMPLETED")).toContain('aria-label="Rebook Knee visit');
    expect(rows("CANCELLED")).toContain('aria-label="Rebook Knee visit');
    expect(rows("ON_THE_WAY")).not.toContain("Rebook");
    expect(rows("COMPLETED", true)).not.toContain("Rebook");
  });
  it("shows Rebook immediately in history, details and the dashboard for a visit completed early", () => {
    vi.useFakeTimers();
    const now = Date.parse("2027-01-02T05:00:00Z");
    vi.setSystemTime(now);
    const visit = {
      ...home, status: "COMPLETED",
      booking: { ...booking, scheduledStart: "2027-01-03T05:30:00Z" },
    };
    const actions = { open: vi.fn(), rebook: vi.fn() };
    const rows = (status: string) => renderToStaticMarkup(
      <VisitRows visits={[{ ...visit, status }]} {...actions} empty="None" />,
    );
    expect(rows("COMPLETED")).toContain('aria-label="Rebook Knee visit');
    expect(rows("CANCELLED")).not.toContain("Rebook");
    expect(rows("ACCEPTED")).not.toContain("Rebook");
    const details = renderToStaticMarkup(
      <Detail visit={visit} gateway={patientAPI} book={vi.fn()} close={vi.fn()} cancel={vi.fn()} track={vi.fn()} />,
    );
    expect(details).toContain(">Rebook</button>");
    const hero = (visits: typeof visit[]) => renderToStaticMarkup(
      <Overview visits={visits} now={now} name="Patient" {...actions} go={vi.fn()} />,
    ).split("</section>")[0];
    expect(hero([visit])).toContain(">Rebook</button>");
    expect(hero([])).not.toContain("Rebook");
    expect(hero([{ ...visit, status: "ACCEPTED" }])).not.toContain("Rebook");
    expect(actions.rebook).not.toHaveBeenCalled();
  });
  it("uses the home lifecycle once and includes clinic appointments in time order", () => {
    const visits = combine([home], [booking, clinic]);
    expect(visits.map((v) => v.status)).toEqual(["CONFIRMED", "ON_THE_WAY"]);
    expect(visits[0].type).toBe("Clinic");
    expect(dateOf(visits[1])).toEqual("2027-01-01");
  });
  it("keeps a session in progress visible, but moves completed and cancelled visits to history", () => {
    const visits = combine(
      [
        home,
        { ...home, bookingId: "c", status: "COMPLETED" },
        { ...home, bookingId: "d", status: "CANCELLED" },
      ],
      [clinic],
    );
    const { upcoming, completed, past } = divide(
      visits,
      Date.parse("2027-01-01T01:00:00Z"),
    );
    expect(upcoming).toEqual([home]);
    expect(completed).toHaveLength(1);
    expect(past).toHaveLength(3);
  });
  it("uses the scheduled instant, not the acceptance time, for the running-late hint", () => {
    const time = Date.parse(booking.scheduledStart);
    for (const state of ["ACCEPTED", "ON_THE_WAY"]) {
      expect(isRunningLate(state, booking.scheduledStart, time)).toBe(false);
      expect(isRunningLate(state, booking.scheduledStart, time + 1)).toBe(true);
    }
    for (const state of [
      "REQUESTED",
      "ASSIGNED",
      "ARRIVED",
      "IN_SESSION",
      "COMPLETED",
      "CANCELLED",
      "NO_SHOW",
    ]) {
      expect(isRunningLate(state, booking.scheduledStart, time + 1)).toBe(
        false,
      );
    }
    expect(isRunningLate("ACCEPTED", "invalid", time)).toBe(false);
  });
  it("keeps delayed home visits visible and never labels clinic appointments late", () => {
    const late = { ...home, status: "ACCEPTED" };
    const now = Date.parse(booking.scheduledStart) + 3600000;
    vi.setSystemTime(now);
    expect(divide([late], now).upcoming).toEqual([late]);
    expect(renderToStaticMarkup(<Status visit={late} />)).toContain(
      "Running late",
    );
    expect(
      renderToStaticMarkup(<Status visit={{ ...late, type: "Clinic" }} />),
    ).toContain("Confirmed");
    expect(
      renderToStaticMarkup(
        <Status visit={{ ...late, status: "IN_SESSION" }} />,
      ),
    ).not.toContain("Running late");
  });
  it("does not require travel or arrival in the patient progress list", () => {
    expect(stepOf({ ...home, status: "ACCEPTED" })).toBe(1);
    expect(stepOf(home)).toBe(1);
    expect(stepOf({ ...home, status: "ARRIVED" })).toBe(1);
    expect(stepOf({ ...home, status: "IN_SESSION" })).toBe(2);
    expect(stepOf({ ...home, status: "COMPLETED" })).toBe(3);
  });
  it("allows cancellation before travel and for eligible clinic visits", () => {
    expect(canCancel(home)).toBe(false);
    expect(canCancel({ ...home, type: "Clinic", status: "ACCEPTED" })).toBe(
      true,
    );
    expect(canCancel({ ...home, status: "ASSIGNED" })).toBe(true);
    expect(canCancel({ ...home, status: "ACCEPTED" })).toBe(true);
    expect(stepOf({ ...home, status: "CANCELLED" })).toEqual(-1);
  });
  it("shows the next day in India and does not call a pending request confirmed", () => {
    const html = renderToStaticMarkup(
      <VisitRows
        visits={[{ ...home, status: "ASSIGNED" }]}
        open={() => {}}
        empty="No visits"
      />,
    );
    expect(html).toContain("Jan");
    expect(html).toContain("Awaiting confirmation");
    expect(html).toContain("2:00 AM");
  });
  it("separates patient signup from clinician review and disables credentials in the preview", () => {
    const render = (url: string, demo: boolean) =>
      renderToStaticMarkup(
        <MemoryRouter initialEntries={[url]}>
          <SignIn
            loginWithOtp={async () => {}}
            registerPatient={async () => {}}
            demo={demo}
          />
        </MemoryRouter>,
      );
    expect(render("/login?mode=register", false)).toContain("Confirm password");
    expect(render("/login", false)).toContain("Password + OTP");
    expect(render("/login", false)).toContain("Email OTP");
    for (const role of ["patient", "physiotherapist"]) {
      const login = render("/login?role=" + role, false);
      expect(login).toContain("Forgot password?");
      expect(login).toContain("Send email code");
      expect(login).toContain("Mobile OTP · Coming soon");
      expect(login).not.toContain('name="phone"');
      expect(login).not.toContain("Get test code");
      expect(login).not.toContain("Use password");
      expect(login).not.toContain('name="password"');
      const reset = render("/login?mode=recover&role=" + role, false);
      expect(reset).toContain("Reset password");
      expect(reset).toContain("Email address");
      expect(reset).toContain("Mobile OTP · Coming soon");
      expect(reset).not.toContain("Full name");
      expect(reset).not.toContain("Professional registration number");
      expect(reset).not.toContain('name="password"');
      expect(login).not.toContain('href="/admin"');
      expect(login).not.toContain('href="/receptionist"');
      expect(login).not.toContain('href="/staff"');
    }
    const preview = render("/login", true);
    expect(preview).not.toContain("Forgot password?");
    expect(preview).toContain("fieldset disabled");
    expect(preview).toContain("Open patient demo");
    const physio = render("/login?role=physiotherapist", true);
    expect(physio).toContain("Open physiotherapist demo");
    expect(physio).toContain('href="/dashboard"');
    expect(render("/login?role=physiotherapist", false)).not.toContain(
      "Create a patient account",
    );
    expect(render("/login?role=physiotherapist", false)).toContain(
      "Create a physiotherapist account",
    );
    const application = render(
      "/login?mode=register&role=physiotherapist",
      false,
    );
    expect(application).toContain("Send email code");
    expect(application).toContain("Mobile OTP · Coming soon");
    expect(application).not.toContain("Mobile number");
    expect(application).toContain('name="email"');
    expect(application).toContain("Professional registration number");
    expect(application).toContain("optional to apply");
    const academic = renderToStaticMarkup(
      <DocumentFields academic uploading={false} change={vi.fn()} />,
    );
    expect(academic).toContain("University roll number");
    expect(academic).toContain(
      "Final BPT result or degree certificate (optional)",
    );
    expect(academic).toContain("Passing year");
    expect(academic).not.toContain('name="licenseNumber"');
    expect(application).toContain("Qualification");
    expect(application).toContain("Registration certificate");
    const missing = render("/login?role=physiotherapist&mode=documents", false);
    expect(missing).toContain("Registration certificate");
    expect(missing).toContain("Send email code");
    expect(missing).toContain('name="email"');
    expect(missing).not.toContain('name="phone"');
    expect(missing).not.toContain("Confirm password");
    expect(application).not.toContain("Referral code");
    expect(physio).not.toContain("Create a physiotherapist account");
    const invite = render("/login?mode=register&ref=ab12cd34ef56", false);
    expect(invite).toContain('value="AB12CD34EF56"');
  });
  it("uses authenticated account roles for destinations and defaults safely for other roles", () => {
    expect(dashboardFor("PATIENT")).toBe("/visits");
    expect(dashboardFor("PHYSIOTHERAPIST")).toBe("/dashboard");
    expect(dashboardFor("RECEPTIONIST")).toBe("/receptionist");
    expect(dashboardFor("PLATFORM_ADMIN")).toBe("/admin");
    expect(signInRole(null, "/dashboard")).toBe("PHYSIOTHERAPIST");
    expect(signInRole("patient", "/dashboard")).toBe("PATIENT");
  });
  it("displays IST callback times and a starting price rather than a guaranteed quote", () => {
    expect(halfHours.length).toBe(18);
    expect(halfHours[0]).toBe("09:00");
    expect(callTime(halfHours[17])).toBe("5:30 PM");
    expect(callTime("12:00")).toBe("12:00 PM");
    expect(visitPrice).toContain("From ₹600");
  });
});
describe("Session refresh", () => {
  function stub() {
    const storage = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    });
    const fetch = vi.fn(async () =>
      Response.json({ accessToken: "new", refreshToken: "new-refresh" }),
    );
    vi.stubGlobal("fetch", fetch);
    setTokens("original", "refresh");
    return { fetch, storage };
  }
  it("shares a single refresh between concurrent requests", async () => {
    const { fetch } = stub();
    expect(
      await Promise.all([refreshAccessToken(), refreshAccessToken()]),
    ).toEqual([true, true]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("preserves the saved session through a network or staging gateway failure", async () => {
    const { fetch, storage } = stub();
    fetch
      .mockRejectedValueOnce(new TypeError("Offline"))
      .mockResolvedValueOnce(
        Response.json({ error: "Staging access required" }, { status: 401 }),
      );
    for (let i = 0; i < 2; i++) {
      await expect(refreshAccessToken()).rejects.toMatchObject({
        code: "SESSION_RETRY",
      });
      expect(storage.get("vedapi_tab_refresh_token")).toBe("refresh");
    }
    expect(await refreshAccessToken()).toBe(true);
  });
  it("recognizes a revoked refresh token", async () => {
    const { fetch } = stub();
    fetch.mockResolvedValueOnce(
      Response.json(
        { error: { code: "INVALID_REFRESH_TOKEN" } },
        { status: 401 },
      ),
    );
    expect(await refreshAccessToken()).toBe(false);
  });
  it("does not restore a signed-out account after a late response", async () => {
    const { storage } = stub();
    const response = refreshAccessToken();
    clearTokens();
    expect(await response).toBe(false);
    expect(storage.size).toBe(0);
  });
});

describe("Clinic booking and home tracking", () => {
  it("keeps the clinic fee, address and appointment duration separate from home visits", () => {
    const form = {
      serviceId: "test",
      patientAddressId: "home",
      date: "2027-01-01",
      startTime: "11:00",
    };
    expect(minutesFor({ ...form, clinic: true })).toBe(30);
    expect(minutesFor(form)).toBe(45);
    expect(clinicPrice).toContain("₹400");
    expect(visitPrice).toContain("₹600");
    expect(
      clinicText({
        id: "1",
        name: "Clinic",
        address: "Lanka",
        city: "Varanasi",
        postalCode: "221005",
        state: null,
      }),
    ).toBe("Clinic, Lanka, Varanasi, 221005");
  });
  it("shows straight-line distance in metres or kilometres", () => {
    const origin = { latitude: 25, longitude: 82 };
    expect(formatDistance(distance(origin, origin))).toBe("0 m");
    expect(
      formatDistance(distance(origin, { ...origin, latitude: 25.01 })),
    ).toBe("1.1 km");
    expect(
      formatDistance(distance(origin, { ...origin, latitude: 25.001 })),
    ).toBe("111 m");
  });
});

it("offers a clinic alternative only when the home address is outside the launch area", () => {
  const message = renderToStaticMarkup(
    <CoverageNotice outsideCoverage locality="Sundarpur" />,
  );
  expect(message).toContain("Coming soon");
  expect(message).toContain("Sundarpur");
  expect(message).toContain("book a clinic visit");
  expect(renderToStaticMarkup(<CoverageNotice outsideCoverage={false} />)).toBe(
    "",
  );
});

it("keeps the saved locality separate from the street and suggests Nagwa when editing", () => {
  const form = renderToStaticMarkup(
    <AddressForm
      initial={{
        id: "home",
        label: "Home",
        addressLine1: "Sample street, Nagwa",
        locality: "Sundarpur",
        city: "Varanasi",
        state: "Uttar Pradesh",
        postalCode: "221005",
        addressLine2: null,
      }}
      onAdd={vi.fn()}
      onClose={vi.fn()}
      busy={false}
    />,
  );
  expect(form).toContain("Edit address");
  expect(form).toMatch(/name="area"[^>]*value="Sundarpur"/);
  expect(form).toMatch(/name="pin"[^>]*value="221005"/);
  expect(form).toContain('<option value="Nagwa"');
  expect(form).toContain("A street name or PIN alone");
});
