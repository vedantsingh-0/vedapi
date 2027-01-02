import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { AuthContext } from "@/auth/useAuth";
import type { AuthUser } from "@/auth/context";
import { commissionCsv } from "@/admin/commissionCsv";
import { CallRow } from "@/admin/Reception";
import AdminPage from "@/pages/AdminPage";
import { BookingItem } from "@/admin/Operations";
import { DaySummary } from "@/admin/Slots";
import type { Booking, Day } from "@/admin/schedule";
import { Application } from "@/admin/Application";
import type { Applicant } from "@/admin/model";
import { Profile } from "@/workspace/Directory";

const user = {
  id: "owner",
  name: "Review Staff",
  email: "owner@example.test",
  role: "PLATFORM_ADMIN",
  accountStatus: "ACTIVE",
  clinicId: null,
};
const profile: Applicant = {
  id: "clinician",
  displayName: "Applicant",
  user: {
    name: "Applicant",
    email: "applicant@example.test",
    accountStatus: "PENDING_VERIFICATION",
    phone: null,
  },
  qualification: "BPT",
  institution: "Test institution",
  licenseNumber: "PRO-456",
  isActive: true,
  verificationStatus: "PENDING",
  verificationNotes: null,
  updatedAt: "2026-04-16T00:00:00.000Z",
  _count: { services: 0, serviceAreas: 0, availabilitySlots: 0 },
};
const render = (current: AuthUser | null, url = "/admin") =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[url]}>
      <AuthContext.Provider
        value={{
          user: current,
          staffLogin: vi.fn(),
          loginWithOtp: vi.fn(),
          logout: vi.fn(),
          loading: false,
          error: null,
          refreshUser: vi.fn(),
          registerPatient: vi.fn(),
        }}
      >
        <AdminPage
          staff={url === "/staff"}
          reception={url === "/receptionist"}
        />
      </AuthContext.Provider>
    </MemoryRouter>,
  );
it("keeps the admin desk separate from other roles and public signup", () => {
  expect(render(null)).toContain("Admin sign in");
  for (const route of ["/admin", "/receptionist", "/staff"]) {
    expect(render(null, route)).toContain("Send email code");
  }
  expect(render(null, "/staff")).toContain("Staff sign in");
  expect(render(null)).not.toContain("Create an account");
  for (const role of ["PATIENT", "PHYSIOTHERAPIST", "CLINIC_ADMIN"]) {
    const html = render({ ...user, role });
    expect(html).toContain("does not have admin access");
    expect(html).not.toContain("Filter by review status");
  }
  expect(render(user)).toContain("Filter by review status");
});
it("shows the receptionist panel only to permitted staff", () => {
  const staff = { ...user, role: "RECEPTIONIST", clinicId: "test" };
  expect(render(staff, "/receptionist")).toContain("Intro calls");
  expect(render(staff)).not.toContain("Filter by review status");
  expect(render(user, "/receptionist")).toContain("Administration");
  expect(render({ ...user, role: "PATIENT" }, "/receptionist")).not.toContain(
    "Loading calls",
  );
  expect(render(null, "/receptionist")).toContain("Receptionist sign in");
});
it("shows the callback number, warns of a clash and does not confirm a conflicting call", () => {
  const html = renderToStaticMarkup(
    <CallRow
      refresh={vi.fn()}
      call={{
        id: "test",
        status: "REQUESTED",
        preferredAt: "2099-01-01T04:30:00.000Z",
        phone: "9000000000",
        conflict: true,
        patient: { firstName: "Test", lastName: "Caller" },
        physiotherapist: { displayName: "Test provider" },
        service: { name: "Test treatment" },
      }}
    />,
  );
  expect(html).toContain("Test Caller");
  expect(html).toContain("tel:+919000000000");
  expect(html).toContain("overlaps a visit");
  expect(html).toContain("Change time");
  expect(html).not.toContain("Confirm call");
});
it("shows the professional number, while withholding the internal ID until approval", () => {
  const pending = renderToStaticMarkup(
    <Application profile={profile} done={vi.fn()} />,
  );
  expect(pending).toContain("PRO-456");
  expect(pending).not.toContain("VDP-");
  expect(pending).toContain("I checked the qualification");
  expect(pending).toContain("disabled");
  expect(pending).toContain("No registration certificate on file");
  const graduate = renderToStaticMarkup(
    <Application
      profile={{
        ...profile,
        licenseNumber: null,
        documents: [{ kind: "QUALIFICATION" }],
      }}
      done={vi.fn()}
    />,
  );
  expect(graduate).toContain("Registration pending");
  expect(graduate).toContain("Review academic details");
  expect(graduate).toContain("Approve academic record");
  expect(graduate).not.toContain("Approve for practice");
  expect(graduate).toContain("disabled");
  expect(
    renderToStaticMarkup(
      <Application
        profile={{ ...profile, documents: [{ kind: "REGISTRATION" }] }}
        done={vi.fn()}
      />,
    ),
  ).toContain("Review certificates");
  const approved = renderToStaticMarkup(
    <MemoryRouter>
      <Application
        profile={{ ...profile, verificationStatus: "VERIFIED" }}
        done={vi.fn()}
      />
    </MemoryRouter>,
  );
  expect(approved).toContain("VDP-clinician");
  expect(approved).toContain("Home visits also need a service area");
  const own = renderToStaticMarkup(
    <Profile
      user={{
        ...user,
        role: "PHYSIOTHERAPIST",
        physiotherapist: {
          id: profile.id,
          verificationStatus: "VERIFIED",
          licenseNumber: "PRO-456",
        },
      }}
      signOut={vi.fn()}
    />,
  );
  expect(own).toContain("VDP-clinician");
  expect(own).toContain("PRO-456");
});

it("provides a date and status filter and a separate slot picker for admins", () => {
  const list = render(user, "/admin?view=bookings");
  expect(list).toContain("All statuses");
  expect(list).toContain("All times in IST");
  const slots = render(user, "/admin?view=slots");
  expect(slots).toContain("Home · 45 min");
  expect(slots).toContain("Clinic · 30 min");
  expect(slots).toContain("Choose a physiotherapist");
  expect(
    render({ ...user, role: "PATIENT" }, "/admin?view=bookings"),
  ).not.toContain("All statuses");
});
it("keeps academic approval separate from final professional approval", () => {
  const renderAcademic = (approved: boolean) =>
    renderToStaticMarkup(
      <Application
        profile={{
          ...profile,
          licenseNumber: null,
          documents: [],
          graduationYear: 2024,
          academicRecord: approved
            ? {
                reviewedAt: "2026-12-30T06:00:00Z",
                source: "UNIVERSITY_PORTAL",
                passingYear: 2024,
                reviewer: { name: "Reviewer" },
              }
            : {
                reviewedAt: null,
                source: null,
                passingYear: null,
                reviewer: null,
              },
        }}
        done={vi.fn()}
      />,
    );
  const open = renderAcademic(false);
  expect(open).toContain("Review academic details");
  expect(open).toContain("Approve academic record");
  expect(open).not.toContain("Approve for practice");
  expect(open).not.toContain("VDP-");
  const reviewed = renderAcademic(true);
  expect(reviewed).toContain("Academic record approved");
  expect(reviewed).toContain("University result portal");
  expect(reviewed).toContain("Sign-in and bookings remain blocked");
  expect(reviewed).not.toContain("Approve academic record");
  expect(reviewed).not.toContain("VDP-");
});
it("shows the booking and date in IST and links to the right clinician's open slots", () => {
  const visit: Booking = {
    id: "test-visit",
    scheduledStart: "2026-12-31T04:30:00Z",
    scheduledEnd: "2026-12-31T05:15:00Z",
    status: "ACCEPTED",
    visitType: "HOME_VISIT",
    durationMinutes: 45,
    createdAt: "2026-12-30T05:00:00Z",
    physiotherapist: { id: "test-provider", displayName: "Test provider" },
    service: { name: "Test treatment", visitType: "HOME_VISIT" },
    homeVisit: { status: "ACCEPTED" },
    statusHistory: [
      { toStatus: "ACCEPTED", createdAt: "2026-12-30T05:00:00Z" },
    ],
  };
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <BookingItem item={visit} />
    </MemoryRouter>,
  );
  expect(html).toContain("10:00");
  expect(html).toContain("10:45");
  expect(html).toContain("date=2026-12-31");
  expect(html).toContain("provider=test-provider");
  expect(html).toContain("Status history");
  const waiting = renderToStaticMarkup(
    <MemoryRouter>
      <BookingItem item={{ ...visit, homeVisit: { status: "ASSIGNED" } }} />
    </MemoryRouter>,
  );
  expect(waiting).toContain("Awaiting confirmation");
  expect(waiting).not.toContain("Confirmed");
  expect(waiting).toContain("Requests");
  const data: Day = {
    provider: visit.physiotherapist,
    date: "2026-12-31",
    hours: [{ startTime: "09:00", endTime: "18:00" }],
    reserved: [visit],
    blocks: [],
    home: ["11:00"],
    clinic: ["11:15"],
    ready: { home: true, clinic: true },
    services: [visit.service],
    areas: [],
  };
  const slots = renderToStaticMarkup(<DaySummary data={data} home={true} />);
  expect(slots).toContain("11:00 AM");
  expect(slots).not.toContain("11:15 AM");
  expect(slots).toContain("Unavailable");
});

it("shows the commission report only on the administration desk", () => {
  expect(render(user, "/admin?view=commissions")).toContain("Completed visits");
  expect(
    render({ ...user, role: "PATIENT" }, "/admin?view=commissions"),
  ).not.toContain("Commissions");
  expect(
    render(
      { ...user, role: "RECEPTIONIST", clinicId: "test" },
      "/receptionist",
    ),
  ).toContain("Visit fees");
});
it("exports rupee amounts, blank unknown fees and safe spreadsheet text", () => {
  const visit = {
    id: "TEST-01",
    patientId: "P-01",
    status: "COMPLETED",
    visitType: "HOME_VISIT" as const,
    scheduledStart: "2027-01-02T06:00:00Z",
    physiotherapist: { id: "a", displayName: '=1+2,"A"' },
    version: 1,
  };
  const csv = commissionCsv([
    { ...visit, fee: 70000, commission: 14000, paid: 5000, due: 9000 },
    { ...visit, fee: null, paid: 0 },
  ]);
  expect(csv).toContain('"700.00","140.00","50.00","90.00","Due"');
  expect(csv).toContain('"","","0.00","","Fee pending"');
  expect(csv).toContain('"\'=1+2,""A"""');
});
