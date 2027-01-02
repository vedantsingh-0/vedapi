import { vedapiId } from "@/auth/roles";
import { useState } from "react";
import {
  ChevronRight,
  Users,
  ShieldCheck,
  Mail,
  UserRound,
} from "lucide-react";
import type { AuthUser } from "@/auth/context";
import {
  findMatches,
  displayName,
  patients,
  shortDate,
  pending,
  type Appointment,
  type Section,
} from "./model";
import { Avatar, VisitList, Modal, SearchBox } from "./ui";

export function Profile({
  user,
  signOut,
  demo = false,
}: {
  user: AuthUser;
  signOut: () => void;
  demo?: boolean;
}) {
  const status = user.physiotherapist?.verificationStatus;
  return (
    <section className="ws-panel ws-profile">
      <div className="ws-patient-head">
        <Avatar name={user.name} />
        <div className="ws-person">
          <h1>{user.name}</h1>
          <p>Physiotherapist</p>
        </div>
      </div>
      <dl>
        <div>
          <dt>
            <Mail />
            {user.phone ? "Mobile number" : "Email"}
          </dt>
          <dd>{user.phone ?? user.email}</dd>
        </div>
        {!demo && status === "VERIFIED" && user.physiotherapist && (
          <>
            <div>
              <dt>Professional registration</dt>
              <dd>{user.physiotherapist.licenseNumber || "Not on file"}</dd>
            </div>
            <div>
              <dt>Vedapi ID</dt>
              <dd className="ws-provider-id">
                {vedapiId(user.physiotherapist.id)}
              </dd>
            </div>
          </>
        )}
        <div>
          <dt>
            <ShieldCheck />
            Verification
          </dt>
          <dd>
            {status === "VERIFIED"
              ? "Verified"
              : (status?.toLowerCase().replace(/_/g, " ") ?? "Not available")}
          </dd>
        </div>
        <div>
          <dt>
            <UserRound />
            Account
          </dt>
          <dd>{user.accountStatus.toLowerCase().replace(/_/g, " ")}</dd>
        </div>
      </dl>
      <button className="ws-secondary" onClick={signOut}>
        {demo ? "Switch role" : "Sign out"}
      </button>
    </section>
  );
}
export function Directory({
  section,
  visits,
  open,
}: {
  section: Section;
  visits: Appointment[];
  open: (v: Appointment) => void;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const matches = findMatches(visits, query);
  const requests = section === "Requests";
  const notes = section === "Session notes";
  const data = requests
    ? matches.filter(pending)
    : notes
      ? [...matches].reverse()
      : matches;
  const groups = patients(data);
  const detail = visits.filter((v) => v.patient.id === selected).reverse();
  return (
    <>
      <div className="ws-page-head ws-row">
        <div>
          <h1>{section}</h1>
          <p className="ws-muted">
            {requests
              ? "Appointments awaiting your response"
              : notes
                ? "Select an appointment to view or add notes"
                : "Patients from your assigned appointments"}
          </p>
        </div>
        <SearchBox
          query={query}
          setQuery={setQuery}
          placeholder={
            section === "Patients" ? "Search patients" : "Search appointments"
          }
        />
      </div>
      <section className="ws-panel ws-directory">
        {section === "Patients" ? (
          groups.length ? (
            groups.map((list) => {
              const p = list[0].patient;
              return (
                <button
                  key={p.id}
                  className="ws-patient-row"
                  onClick={() => setSelected(p.id)}
                >
                  <Avatar name={displayName(p)} />
                  <span className="ws-person">
                    <strong>{displayName(p)}</strong>
                    <small>
                      {list.length}{" "}
                      {list.length === 1 ? "appointment" : "appointments"}
                    </small>
                  </span>
                  <span className="ws-muted">
                    {shortDate(list[list.length - 1].start)}
                  </span>
                  <ChevronRight className="ws-chevron" />
                </button>
              );
            })
          ) : (
            <div className="ws-empty">
              <Users />
              {query ? "No matching patients." : "No assigned patients yet."}
            </div>
          )
        ) : (
          <VisitList
            visits={data}
            open={open}
            dates
            showNotes={notes}
            empty={
              query
                ? "No matching appointments."
                : requests
                  ? "No new requests."
                  : "No appointments yet."
            }
          />
        )}
      </section>
      {detail.length > 0 && (
        <Modal
          title={displayName(detail[0].patient)}
          onClose={() => setSelected(null)}
          wide
        >
          <h3>Appointments</h3>
          <VisitList
            visits={detail}
            open={(v) => {
              setSelected(null);
              open(v);
            }}
            dates
          />
        </Modal>
      )}
    </>
  );
}
