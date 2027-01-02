import { Link } from "react-router-dom";
import { dashboardFor, loginFor, type PortalRole } from "./roles";

const labels = {
  PATIENT: "patient",
  PHYSIOTHERAPIST: "physiotherapist",
};

export function RoleNotice({
  current,
  requested,
}: {
  current: PortalRole;
  requested: PortalRole;
}) {
  return (
    <main className="vedapi vd-auth vd-role-notice">
      <section className="vd-box">
        <h1>Signed in as a {labels[current]}</h1>
        <p>
          To use the {labels[requested]} dashboard, sign in with that account in
          a separate tab. This tab will stay signed in.
        </p>
        <a
          className="primary"
          href={loginFor(requested)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open {labels[requested]} sign-in in a new tab
        </a>
        <Link className="vd-back" to={dashboardFor(current)}>
          Return to my {labels[current]} dashboard
        </Link>
      </section>
    </main>
  );
}
