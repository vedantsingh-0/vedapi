import { Link } from "react-router-dom";
import { useState } from "react";
import { Copy, ShieldCheck, X } from "lucide-react";
import { vedapiId } from "@/auth/roles";
import { api, ApiError } from "@/api/client";

import { statusName, type Applicant } from "./model";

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
  async function review(action: "VERIFIED" | "REJECTED") {
    if (
      busy ||
      disabled ||
      (action === "VERIFIED" && (!checked || !complete)) ||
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
          {!complete ? (
            <p role="alert">Missing credentials. Approval is unavailable.</p>
          ) : (
            <label className="ad-check">
              <input
                type="checkbox"
                checked={checked}
                disabled={busy}
                onChange={(e) => setChecked(e.target.checked)}
              />
              I checked the qualification and registration against the original
              credentials.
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
            <button
              type="button"
              className="primary"
              disabled={busy || !checked || !complete}
              onClick={() => void review("VERIFIED")}
            >
              <ShieldCheck size={18} />
              {busy ? "Saving…" : "Approve"}
            </button>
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
