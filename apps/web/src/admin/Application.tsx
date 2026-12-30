import { Link } from "react-router-dom";
import { useState } from "react";
import { Copy, ShieldCheck, X } from "lucide-react";
import { vedapiId } from "@/auth/roles";
import { api, ApiError } from "@/api/client";

import { statusName, type Applicant } from "./model";
import { AcademicReview, type AcademicDecision } from "./AcademicReview";

function InternalId({ id }: { id: string }) {
  const [copy, setCopy] = useState("");
  async function copyId() {
    try {
      await navigator.clipboard.writeText(vedapiId(id));
      setCopy("Copied");
    } catch {
      setCopy("Select and copy the ID manually.");
    }
  }
  return (
    <div>
      <dt>Vedapi ID</dt>
      <dd>
        {vedapiId(id)}{" "}
        <button className="admin-link" onClick={copyId} type="button">
          <Copy size={15} /> Copy
        </button>{" "}
        <span role="status">{copy}</span>
      </dd>
    </div>
  );
}

export function Application({
  profile,
  done,
}: {
  profile: Applicant;
  done: (text: string) => void;
}) {
  const [files, setFiles] =
    useState<
      { kind: string; mime: string; data: string; rollNumber?: string }[]
    >();
  const [rollNumber, setRollNumber] = useState<string>();
  const [opened, setOpened] = useState<string[]>([]);
  const hasCertificate = profile.documents?.some(
    (d) => d.kind === "REGISTRATION",
  );
  const hasAcademic = profile.documents?.some(
    (d) => d.kind === "QUALIFICATION",
  );
  const academic =
    !!profile.academicRecord || (hasAcademic && !profile.licenseNumber);
  const reviewed =
    !!files?.some((d) => d.kind === "REGISTRATION") &&
    files.every((d) => opened.includes(d.kind));
  async function viewDocuments() {
    setMessage("");
    setBusy(true);
    try {
      const result = await api.get<{
        rollNumber?: string;
        documents: {
          kind: string;
          mime: string;
          data: string;
          rollNumber?: string;
        }[];
      }>(
        "/api/physiotherapists/" +
          encodeURIComponent(profile.id) +
          "/documents",
      );
      setFiles(result.documents);
      setRollNumber(result.rollNumber);
      if (!result.documents.length && !result.rollNumber)
        setMessage("No documents found. Refresh the application.");
    } catch (e) {
      setMessage(
        e instanceof ApiError
          ? e.message
          : "Could not load the certificates. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  const [note, setNote] = useState("");
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const { user, verificationStatus: status, _count: setup } = profile;
  const disabled =
    !profile.isActive ||
    !["PENDING_VERIFICATION", "ACTIVE"].includes(user.accountStatus);
  const complete = [
    profile.qualification,
    profile.institution,
    profile.licenseNumber,
  ].every((value) => value?.trim());
  async function approveAcademic(decision: AcademicDecision) {
    if (busy || disabled || !rollNumber || status !== "PENDING") return;
    if (
      !window.confirm(
        "Approve the academic record for " +
          user.name +
          "? This does not enable sign-in or bookings.",
      )
    )
      return;
    setMessage("");
    setBusy(true);
    try {
      await api.post(
        "/api/physiotherapists/" +
          encodeURIComponent(profile.id) +
          "/academic-review",
        { ...decision, reviewedAt: profile.updatedAt },
      );
      done(
        user.name +
          "’s academic record approved. Professional registration is still pending.",
      );
    } catch (err) {
      setMessage(
        err instanceof ApiError
          ? err.message
          : "Could not save the academic review. Refresh before trying again.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function review(action: "VERIFIED" | "REJECTED") {
    if (
      busy ||
      disabled ||
      (action === "VERIFIED" && (!checked || !complete || !reviewed)) ||
      (action === "REJECTED" && !note.trim())
    )
      return;
    const approve = action === "VERIFIED";
    if (
      !window.confirm(
        approve
          ? "Approve " + user.name + " and allow sign in?"
          : "Reject " + user.name + " and block sign in?",
      )
    )
      return;
    setMessage("");
    setBusy(true);
    try {
      await api.patch(
        "/api/physiotherapists/" +
          encodeURIComponent(profile.id) +
          "/verification",
        {
          verificationStatus: action,
          documentsChecked: approve && reviewed && checked,
          verificationNotes: note.trim() || null,
          reviewedAt: profile.updatedAt,
        },
      );
      done(
        approve
          ? user.name + " approved. Vedapi ID: " + vedapiId(profile.id)
          : user.name + " rejected. Sign in is blocked.",
      );
    } catch (err) {
      setMessage(
        err instanceof ApiError
          ? err.message
          : "Could not save the decision. Refresh and check the status before trying again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ad-sheet" aria-label="Application details">
      <div className="ad-row">
        <h2>{user.name}</h2>
        <span className={"ad-status " + status}>{statusName[status]}</span>
      </div>
      <p>
        {user.email}
        {user.phone && " · " + user.phone}
      </p>
      <dl>
        <div>
          <dt>Qualification</dt>
          <dd>{profile.qualification || "Not on file"}</dd>
        </div>
        <div>
          <dt>Institution</dt>
          <dd>{profile.institution || "Not on file"}</dd>
        </div>
        <div>
          <dt>Professional registration</dt>
          <dd>{profile.licenseNumber || "Not on file"}</dd>
        </div>
        {status === "VERIFIED" && <InternalId id={profile.id} />}
        {profile.verificationNotes && (
          <div>
            <dt>Last review note</dt>
            <dd>{profile.verificationNotes}</dd>
          </div>
        )}
      </dl>
      {status !== "PENDING" && profile.academicRecord?.reviewedAt && (
        <AcademicReview
          profile={profile}
          busy={busy}
          approve={approveAcademic}
        />
      )}
      {disabled ? (
        <p role="alert">
          This account is disabled. Review cannot reactivate it.
        </p>
      ) : status === "VERIFIED" ? (
        <>
          <h3>Booking setup</h3>
          <Link
            className="admin-link ad-times-link"
            to={"/admin?view=slots&provider=" + encodeURIComponent(profile.id)}
          >
            View available slots
          </Link>
          <p>
            {setup.services} active treatments · {setup.serviceAreas} service
            areas · {setup.availabilitySlots} weekly time slots
          </p>
          {(!setup.services || !setup.availabilitySlots) && (
            <p>Set up treatments and weekly hours before accepting bookings.</p>
          )}
          {!setup.serviceAreas && <p>Home visits also need a service area.</p>}
        </>
      ) : (
        <>
          <h3>{academic ? "Academic details" : "Submitted certificates"}</h3>
          {!hasCertificate && !academic && (
            <p role="alert">
              No registration certificate on file. Ask the applicant to use “Add
              a missing certificate” on the physiotherapist sign-in page.
            </p>
          )}
          {(hasCertificate || hasAcademic || academic) &&
            (!files ? (
              <button
                type="button"
                className="admin-link"
                disabled={busy}
                onClick={() => void viewDocuments()}
              >
                {academic && !hasCertificate
                  ? "Review academic details"
                  : "Review certificates"}
                {!!profile.documents?.length &&
                  " (" + profile.documents.length + ")"}
              </button>
            ) : (
              <div className="ad-certificates">
                {files.map((f) => {
                  const label =
                    f.kind === "REGISTRATION"
                      ? "Registration certificate"
                      : "Qualification certificate";
                  const pdf = f.mime === "application/pdf";
                  const uri = "data:" + f.mime + ";base64," + f.data;
                  return (
                    <div key={f.kind}>
                      <strong>
                        {f.rollNumber
                          ? "Final result or degree certificate"
                          : label}
                      </strong>
                      {pdf ? (
                        <a
                          className="admin-link"
                          download={f.kind + ".pdf"}
                          href={uri}
                          onClick={() =>
                            setOpened((current) => [...current, f.kind])
                          }
                        >
                          Download PDF to check
                        </a>
                      ) : (
                        <img
                          alt={label}
                          src={uri}
                          onLoad={() =>
                            setOpened((current) => [...current, f.kind])
                          }
                          onError={() =>
                            setMessage(
                              "Cannot display the certificate. Ask the applicant for a valid file.",
                            )
                          }
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          {status === "PENDING" && (academic || !!rollNumber) && (
            <AcademicReview
              profile={profile}
              rollNumber={rollNumber}
              busy={busy}
              approve={approveAcademic}
            />
          )}
          {!complete ? (
            <p role="alert">
              {!profile.licenseNumber
                ? "Registration pending. Ask the applicant to use “Add a missing certificate” on the physiotherapist sign-in page before professional approval."
                : "Missing credentials. Approval is unavailable."}
            </p>
          ) : (
            <label className="ad-check">
              <input
                type="checkbox"
                checked={checked}
                disabled={busy || !reviewed}
                onChange={(e) => setChecked(e.target.checked)}
              />
              I checked the qualification and verified the registration against
              the issuing authority’s records.
            </label>
          )}
          <label className="ad-note">
            Review note (required to reject)
            <textarea
              value={note}
              disabled={busy}
              onChange={(e) => setNote(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="Record the reason for your decision"
            />
          </label>
          {message && (
            <p role="alert" className="admin-error">
              {message}
            </p>
          )}
          <div className="ad-actions">
            {complete && (
              <button
                type="button"
                className="primary"
                disabled={busy || !checked || !complete || !reviewed}
                onClick={() => void review("VERIFIED")}
              >
                <ShieldCheck size={18} />
                {busy ? "Saving…" : "Approve for practice"}
              </button>
            )}
            <button
              type="button"
              className="ad-reject"
              disabled={busy || !note.trim()}
              onClick={() => void review("REJECTED")}
            >
              <X size={17} /> Reject
            </button>
          </div>
        </>
      )}
    </section>
  );
}
