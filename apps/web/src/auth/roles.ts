export type PortalRole = "PATIENT" | "PHYSIOTHERAPIST";
export function dashboardFor(role: string): string {
  if (role === "RECEPTIONIST") return "/receptionist";
  if (role === "PLATFORM_ADMIN") return "/admin";
  if (role === "PATIENT") return "/visits";
  if (role === "PHYSIOTHERAPIST") return "/dashboard";
  return "/";
}
export function roleHint(path?: string): PortalRole {
  return path === "/dashboard" ? "PHYSIOTHERAPIST" : "PATIENT";
}
export function loginFor(role: PortalRole) {
  return "/login?role=" + role.toLowerCase();
}
export function signInRole(query: string | null, from?: string): PortalRole {
  if (query === "physiotherapist") return "PHYSIOTHERAPIST";
  if (query === "patient") return "PATIENT";
  return roleHint(from);
}

// Public-facing internal identifier, not a credential or professional registration.
export function vedapiId(profileId: string) {
  return "VDP-" + profileId;
}
