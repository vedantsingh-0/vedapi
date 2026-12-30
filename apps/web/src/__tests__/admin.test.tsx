import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { AuthContext } from "@/auth/useAuth";
import type { AuthUser } from "@/auth/context";
import AdminPage from "@/pages/AdminPage";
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
const render = (current: AuthUser | null) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={["/admin"]}>
      <AuthContext.Provider
        value={{
          user: current,
          login: vi.fn(),
          logout: vi.fn(),
          loading: false,
          error: null,
          refreshUser: vi.fn(),
          registerPatient: vi.fn(),
        }}
      >
        <AdminPage />
      </AuthContext.Provider>
    </MemoryRouter>,
  );
it("keeps the admin desk separate from other roles and public signup", () => {
  expect(render(null)).toContain("Admin sign in");
  expect(render(null)).not.toContain("Create an account");
  for (const role of ["PATIENT", "PHYSIOTHERAPIST", "CLINIC_ADMIN"]) {
    const html = render({ ...user, role });
    expect(html).toContain("does not have admin access");
    expect(html).not.toContain("Filter by review status");
  }
  expect(render(user)).toContain("Filter by review status");
});
it("shows the professional number, while withholding the internal ID until approval", () => {
  const pending = renderToStaticMarkup(
    <Application profile={profile} done={vi.fn()} />,
  );
  expect(pending).toContain("PRO-456");
  expect(pending).not.toContain("VDP-");
  expect(pending).toContain("I checked the qualification");
  expect(pending).toContain("disabled");
  const approved = renderToStaticMarkup(
    <Application
      profile={{ ...profile, verificationStatus: "VERIFIED" }}
      done={vi.fn()}
    />,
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
