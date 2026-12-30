import { useState } from "react";
import { GraduationCap } from "lucide-react";
import type { Applicant } from "./model";

const sources: Record<string, string> = {
  UNIVERSITY_PORTAL: "University result portal",
  REGISTRAR: "Confirmation from the university registrar",
  DIGILOCKER: "DigiLocker / NAD with applicant consent",
};
export type AcademicDecision = {
  source: string;
  passingYear: number;
  confirmed: true;
};

export function AcademicReview({
  profile,
  rollNumber,
  busy,
  approve,
}: {
  profile: Applicant;
  rollNumber?: string;
  busy: boolean;
  approve: (decision: AcademicDecision) => void;
}) {
  const [source, setSource] = useState("");
  const [year, setYear] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const record = profile.academicRecord;
  if (record?.reviewedAt) {
    return (
      <section className="ad-academic" aria-label="Academic review">
        <h3>Academic record approved</h3>
        <p>
          {sources[record.source ?? ""]} · Passed in {record.passingYear}
        </p>
        <p>
          Reviewed by {record.reviewer?.name} on{" "}
          {new Date(record.reviewedAt).toLocaleDateString("en-IN", {
            timeZone: "Asia/Kolkata",
            dateStyle: "medium",
          })}
          .
        </p>
        {profile.verificationStatus === "PENDING" && (
          <p>
            Professional registration is still pending. Sign-in and bookings
            remain blocked.
          </p>
        )}
      </section>
    );
  }
  if (
    profile.verificationStatus !== "PENDING" ||
    profile.user.accountStatus !== "PENDING_VERIFICATION"
  )
    return null;
  const passingYear = Number(year);
  const ready =
    !!rollNumber &&
    !!profile.qualification?.trim() &&
    !!profile.institution?.trim() &&
    Object.prototype.hasOwnProperty.call(sources, source) &&
    Number.isInteger(passingYear) &&
    passingYear >= 1950 &&
    passingYear <= new Date().getFullYear() &&
    (!profile.graduationYear || profile.graduationYear === passingYear);
  return (
    <section className="ad-academic" aria-label="Academic review">
      <h3>Academic approval</h3>
      <p>
        Look up the roll number with the awarding university. A screenshot alone
        is not proof. This approval does not enable sign-in or bookings.
      </p>
      {rollNumber ? (
        <>
          <p>
            University roll number: <strong>{rollNumber}</strong>
            {profile.graduationYear &&
              " · Reported passing year: " + profile.graduationYear}
          </p>
          <div className="ad-academic-fields">
            <label>
              Official source
              <select
                value={source}
                disabled={busy}
                onChange={(e) => {
                  setSource(e.target.value);
                  setConfirmed(false);
                }}
              >
                <option value="">Select where you checked</option>
                {Object.entries(sources).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Verified passing year
              <input
                type="number"
                min={1950}
                max={new Date().getFullYear()}
                placeholder="YYYY"
                value={year}
                disabled={busy}
                onChange={(e) => {
                  setYear(e.target.value);
                  setConfirmed(false);
                }}
              />
            </label>
          </div>
          {profile.graduationYear &&
            year &&
            passingYear !== profile.graduationYear && (
              <p role="alert">
                The year differs from the application. Resolve the mismatch
                before approving.
              </p>
            )}
          <label className="ad-check">
            <input
              type="checkbox"
              disabled={!ready || busy}
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            I checked the official record with the applicant’s consent. The
            name, roll number, course, passing year and final result match.
          </label>
        </>
      ) : (
        <p>Open the academic details to see the roll number.</p>
      )}
      <div className="ad-actions">
        <button
          type="button"
          className="primary"
          disabled={!ready || !confirmed || busy}
          onClick={() => approve({ source, passingYear, confirmed: true })}
        >
          <GraduationCap size={18} /> Approve academic record
        </button>
      </div>
    </section>
  );
}
