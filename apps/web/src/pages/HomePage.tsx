import { useEffect } from "react";
import { Link } from "react-router-dom";
import { dashboardFor } from "@/auth/roles";
import { useAuth } from "@/auth/useAuth";
import "../visits/vedapi.css";

const areas = (import.meta.env.VITE_PILOT_AREAS || "Lanka, Durgakund")
  .split(",")
  .map((x: string) => x.trim());
const city = import.meta.env.VITE_PILOT_CITY || "Varanasi";

export function Brand() {
  return (
    <Link to="/" className="brand" aria-label="Vedapi home">
      <span aria-hidden="true" className="brand-mark">
        <i />
        <i />
        <i />
      </span>
      Vedapi
    </Link>
  );
}

function HomePage() {
  useEffect(() => {
    document.title = "Vedapi | Home physiotherapy in " + city;
  }, []);
  const { user, logout, loading } = useAuth();
  const therapist = user?.role === "PHYSIOTHERAPIST";
  const patient = user?.role === "PATIENT";
  const action = therapist
    ? "/dashboard"
    : patient
      ? "/visits?view=book"
      : "/visits";
  const label = therapist ? "Open dashboard" : "Book a visit";
  return (
    <div className="vedapi">
      <header className="v-head wrap">
        <Brand />
        <nav aria-label="Main">
          <a href="#care">Services</a>
          <a href="#process">How it works</a>
          <a href="#coverage">Service areas</a>
        </nav>
        <div className="head-actions">
          {patient && <Link to="/visits">My dashboard</Link>}
          {user ? (
            <button onClick={() => void logout()}>Sign out</button>
          ) : (
            <Link to="/login">Sign in</Link>
          )}
          {!patient && (
            <Link className="primary v-top" to={action}>
              {therapist ? "Dashboard" : "Book a visit"}
            </Link>
          )}
        </div>
      </header>
      <main>
        <section className="hero">
          <div
            className="hero-photo"
            role="img"
            aria-label="A physiotherapist guiding a shoulder exercise at home"
          />
          <div className="wrap hero-body">
            <p className="city">Clinic and home visits in {city}</p>
            <h1>
              Physiotherapy
              <br />
              <em>at home or in clinic.</em>
            </h1>
            <p className="intro">
              Clinic visits from ₹400 and home visits from ₹600. Choose a
              treatment and a time that suits you.
            </p>
            <div className="hero-actions">
              <Link className="primary" to={action}>
                {loading ? "Book a visit" : label}
              </Link>
              <a href="#process" className="text-link">
                How it works
              </a>
            </div>
          </div>
        </section>
        <section className="wrap section" id="care">
          <h2>How we can help</h2>
          <div className="care-grid">
            {[
              [
                "Everyday mobility",
                "Support for back, neck and joint discomfort.",
              ],
              [
                "Post-surgery recovery",
                "Guided movement as you recover from surgery.",
              ],
              [
                "Neurological rehabilitation",
                "Exercises for balance, coordination and mobility.",
              ],
            ].map(([title, desc], i) => (
              <article key={title}>
                <img
                  src={"/vedapi/service-" + i + ".webp"}
                  loading="lazy"
                  alt=""
                />
                <h3>{title}</h3>
                <p>{desc}</p>
              </article>
            ))}
          </div>
        </section>
        <section className="process" id="process">
          <div className="wrap section">
            <h2>How to book a visit</h2>
            <div className="care-grid">
              <article>
                <h3>Choose your visit</h3>
                <p>
                  Sign in, choose a clinic or home visit, then select your
                  treatment and preferred time.
                </p>
              </article>
              <article>
                <h3>Find a physiotherapist</h3>
                <p>
                  See who is available for your visit. Choose a therapist and
                  review your request.
                </p>
              </article>
              <article>
                <h3>Check your visit status</h3>
                <p>
                  Open your dashboard to see when your physiotherapist accepts
                  and when they’re on the way.
                </p>
              </article>
            </div>
          </div>
        </section>
        <section className="wrap section coverage" id="coverage">
          <div>
            <h2>Service areas</h2>
            <p>
              {areas.join(" and ")} in {city}. Availability depends on your
              address and the therapist’s schedule.
            </p>
          </div>
          <Link to={action} className="primary">
            {label}
          </Link>
        </section>
      </main>
      <footer className="wrap v-footer">
        <Brand />
        <Link
          to={user ? dashboardFor(user.role) : "/login?role=physiotherapist"}
        >
          {therapist
            ? "Therapist dashboard"
            : patient
              ? "Patient dashboard"
              : "Physiotherapist sign in"}
        </Link>
      </footer>
    </div>
  );
}
export default HomePage;
