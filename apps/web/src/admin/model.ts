export type Status = "PENDING" | "VERIFIED" | "REJECTED";
export type Applicant = {
  id: string;
  displayName: string;
  user: {
    name: string;
    email: string | null;
    phone: string | null;
    accountStatus: string;
  };
  documents?: { kind: string }[];
  graduationYear?: number | null;
  academicRecord?: {
    reviewedAt: string | null;
    source: string | null;
    passingYear: number | null;
    reviewer: { name: string } | null;
  } | null;
  qualification: string | null;
  institution: string | null;
  licenseNumber: string | null;
  verificationStatus: Status;
  verificationNotes: string | null;
  updatedAt: string;
  isActive: boolean;
  _count: { services: number; serviceAreas: number; availabilitySlots: number };
};
export const statusName = {
  PENDING: "Pending",
  VERIFIED: "Approved",
  REJECTED: "Rejected",
};
