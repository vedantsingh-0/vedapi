import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ScheduleView, type ScheduleViewProps } from "../components/ScheduleView";
import type { AssignedBooking, AssignedHomeVisit } from "../schedule/types";

/**
 * ScheduleView render tests via react-dom/server static markup (no DOM
 * library needed). Assert on rendered text/buttons per state - the backend
 * remains the authority for every transition/role.
 */

function baseProps(over: Partial<ScheduleViewProps> = {}): ScheduleViewProps {
  return {
    loading: false,
    fullError: null,
    warning: null,
    actionError: null,
    dayOffset: 0,
    onDayChange: vi.fn(),
    onRetry: vi.fn(),
    clinicAppointments: [],
    homeVisits: [],
    busyVisitId: null,
    canAct: true,
    onAction: vi.fn(),
    ...over,
  };
}

const booking: AssignedBooking = {
  id: "booking-1",
  visitType: "CLINIC_VISIT",
  scheduledStart: "2026-06-15T14:00:00.000Z",
  scheduledEnd: "2026-06-15T15:00:00.000Z",
  durationMinutes: 60,
  status: "CONFIRMED",
  patient: { id: "p1", firstName: "Ada", lastName: "Lovelace", email: null, phone: "+1000" },
  service: { id: "s1", name: "Physio Session", visitType: "CLINIC_VISIT" },
};

function homeVisit(status: string, id = "hv-1"): AssignedHomeVisit {
  return {
    id,
    bookingId: "booking-1",
    status,
    assignedAt: null,
    acceptedAt: null,
    onTheWayAt: null,
    arrivedAt: null,
    sessionStartAt: null,
    sessionEndAt: null,
    completedAt: null,
    cancellationReason: null,
    createdAt: "2026-06-15T13:00:00.000Z",
    updatedAt: "2026-06-15T13:00:00.000Z",
    booking: {
      id: "booking-1",
      scheduledStart: "2026-06-15T14:00:00.000Z",
      scheduledEnd: "2026-06-15T15:00:00.000Z",
      durationMinutes: 60,
      status: "ACCEPTED",
      visitType: "HOME_VISIT",
      service: { id: "s2", name: "Home Physio" },
      patient: { id: "p1", firstName: "Ada", lastName: "Lovelace", phone: "+1000" },
      patientAddress: {
        id: "a1",
        label: "Home",
        addressLine1: "1 Main St",
        addressLine2: null,
        city: "Bengaluru",
        state: "KA",
        postalCode: "560001",
      },
    },
  };
}

describe("ScheduleView loading", () => {
  it("shows a loading indicator while fetching", () => {
    const html = renderToStaticMarkup(<ScheduleView {...baseProps({ loading: true })} />);
    expect(html).toContain("Loading schedule");
  });
});

describe("ScheduleView error states", () => {
  it("shows the full error panel with retry when both sources fail", () => {
    const html = renderToStaticMarkup(
      <ScheduleView
        {...baseProps({ fullError: "Server is down." })}
      />,
    );
    expect(html).toContain("Could not load your schedule");
    expect(html).toContain("Server is down.");
    expect(html).toContain("Try again");
    // No appointment data rendered in the error state.
    expect(html).not.toContain("Ada Lovelace");
  });

  it("shows a warning banner but still renders the healthy list", () => {
    const html = renderToStaticMarkup(
      <ScheduleView
        {...baseProps({ warning: "Home visits could not be loaded.", clinicAppointments: [booking] })}
      />,
    );
    expect(html).toContain("Home visits could not be loaded.");
    expect(html).toContain("Ada Lovelace");
  });

  it("shows the lifecycle action error banner", () => {
    const html = renderToStaticMarkup(
      <ScheduleView
        {...baseProps({ actionError: "Cannot transition", clinicAppointments: [booking] })}
      />,
    );
    expect(html).toContain("Cannot transition");
  });
});

describe("ScheduleView empty states", () => {
  it("shows empty states when there is nothing scheduled", () => {
    const html = renderToStaticMarkup(<ScheduleView {...baseProps()} />);
    expect(html).toContain("No clinic appointments for this day");
    expect(html).toContain("No home visits for this day");
  });
});

describe("ScheduleView content", () => {
  it("renders a clinic appointment with patient, service and status", () => {
    const html = renderToStaticMarkup(
      <ScheduleView {...baseProps({ clinicAppointments: [booking] })} />,
    );
    expect(html).toContain("Ada Lovelace");
    expect(html).toContain("Physio Session");
    expect(html).toContain("CONFIRMED");
  });

  it("renders day navigation controls", () => {
    const html = renderToStaticMarkup(<ScheduleView {...baseProps()} />);
    expect(html).toContain("Daily schedule");
    expect(html).toContain("Refresh");
    expect(html).toContain("Today");
  });
});

describe("ScheduleView lifecycle actions", () => {
  it("shows Accept for an ASSIGNED home visit", () => {
    const html = renderToStaticMarkup(
      <ScheduleView {...baseProps({ homeVisits: [homeVisit("ASSIGNED")] })} />,
    );
    expect(html).toContain("Accept");
    expect(html).not.toContain("Complete");
  });

  it("offers Start session with optional travel and never requires a separate arrival", () => {
    for (const state of ["ACCEPTED", "ON_THE_WAY"]) {
      const html = renderToStaticMarkup(
        <ScheduleView {...baseProps({ homeVisits: [homeVisit(state)] })} />,
      );
      expect(html).toContain("Start session");
      expect(html).not.toContain("Arrived");
      expect(html.includes("On the way (optional)")).toBe(state === "ACCEPTED");
    }
  });

  it("shows Patient not available only for a confirmed overdue home visit", () => {
    const visit = homeVisit("ACCEPTED");
    visit.booking.status = "CONFIRMED";
    const render = () => renderToStaticMarkup(
      <ScheduleView {...baseProps({ homeVisits: [visit] })} />,
    );
    const start = Date.parse(visit.booking.scheduledStart);
    try {
      vi.setSystemTime(start);
      expect(render()).not.toContain("Patient not available");
      vi.setSystemTime(start + 1);
      for (const status of ["ACCEPTED", "ON_THE_WAY", "ARRIVED"]) {
        visit.status = status;
        expect(render()).toContain("Patient not available");
        expect(render()).toContain("Start session");
      }
      visit.booking.status = "CANCELLED";
      expect(render()).not.toContain("Patient not available");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows no action buttons for a COMPLETED visit", () => {
    const html = renderToStaticMarkup(
      <ScheduleView {...baseProps({ homeVisits: [homeVisit("COMPLETED")] })} />,
    );
    expect(html).toContain("COMPLETED");
    expect(html).not.toContain("Accept");
    expect(html).not.toContain("Complete");
  });

  it("hides actions from non-physiotherapist viewers", () => {
    const html = renderToStaticMarkup(
      <ScheduleView
        {...baseProps({ homeVisits: [homeVisit("ASSIGNED")], canAct: false })}
      />,
    );
    expect(html).not.toContain("Accept");
  });

  it("disables action buttons while an action is in flight (duplicate-submit guard)", () => {
    const html = renderToStaticMarkup(
      <ScheduleView
        {...baseProps({ homeVisits: [homeVisit("ASSIGNED")], busyVisitId: "hv-1" })}
      />,
    );
    expect(html).toContain("disabled");
    expect(html).toContain("Working...");
  });

  it("disables the OTHER visit's buttons too while one action is in flight", () => {
    const other = homeVisit("ASSIGNED", "hv-2");
    const html = renderToStaticMarkup(
      <ScheduleView
        {...baseProps({ homeVisits: [homeVisit("ASSIGNED"), other], busyVisitId: "hv-1" })}
      />,
    );
    // Both visits render an Accept button, but all buttons are disabled.
    expect(html.match(/disabled/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });
});
