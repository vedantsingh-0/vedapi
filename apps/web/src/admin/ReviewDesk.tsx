import { HolidayAlerts } from "./HolidayAlerts";
import { WorkDesk } from "./WorkDesk";
import { Link, useSearchParams } from "react-router-dom";
import { useEffect, useState, type FormEvent } from "react";
import {
  CalendarDays,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  LogOut,
  RefreshCw,
  Search,
} from "lucide-react";
import type { AuthUser } from "@/auth/context";
import { api, ApiError } from "@/api/client";
import { Application } from "./Application";
import { statusName, type Applicant, type Status } from "./model";
import { Brand } from "./Brand";
import { Commissions } from "./Commissions";
import { Operations } from "./Operations";

type Overview = {
  patients: number;
  bookings: number;
  calls: number;
  services: number;
  pending: number;
  verified: number;
  rejected: number;
};
type Queue = {
  physiotherapists: Applicant[];
  totalPages: number;
  total: number;
};
const filters: Status[] = ["PENDING", "VERIFIED", "REJECTED"];

export function ReviewDesk({
  user,
  logout,
  busy,
}: {
  user: AuthUser;
  logout: () => Promise<void>;
  busy: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const value = params.get("view");
  const applicant = params.get("applicant");
  const view =
    value === "work" ||
    value === "commissions" ||
    value === "bookings" ||
    value === "slots" ||
    value === "calls" ||
    value === "treatments"
      ? value
      : "applications";
  const [overview, setOverview] = useState<Overview>();
  const [queue, setQueue] = useState<Queue>();
  const [filter, setFilter] = useState<Status>("PENDING");
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    setQueue(undefined);
    setError("");
    if (view !== "applications") {
      void api
        .get<Overview>("/api/admin/overview")
        .then((data) => {
          if (!cancelled) setOverview(data);
        })
        .catch(() => {
          if (!cancelled) setOverview(undefined);
        });
      return () => {
        cancelled = true;
      };
    }
    const params = new URLSearchParams({
      verificationStatus: applicant ? "PENDING" : filter,
      page: String(applicant ? 1 : page),
      limit: "12",
      name: applicant ? "" : name,
    });
    if (applicant) params.set("applicant", applicant);
    void Promise.all([
      api.get<Overview>("/api/admin/overview"),
      api.get<Queue>("/api/physiotherapists?" + params),
    ])
      .then(([info, data]) => {
        if (cancelled) return;
        setOverview(info);
        if (page > 1 && !data.physiotherapists.length) {
          setPage(1);
          return;
        }
        setQueue(data);
        setSelected(data.physiotherapists[0]?.id);
      })
      .catch((err) => {
        if (!cancelled) {
          setOverview(undefined);
          setError(
            err instanceof ApiError
              ? err.message
              : "Could not load applications. Try refreshing.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [filter, name, page, revision, view, applicant]);
  const profile = queue?.physiotherapists.find((item) => item.id === selected);
  function change(status: Status, search: string, next = 1, feedback = "") {
    if (applicant) setParams({});
    setQueue(undefined);
    setSelected(undefined);
    setFilter(status);
    setQuery(search);
    setName(search);
    setNotice(feedback);
    setPage(next);
    setRevision((current) => current + 1);
  }
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    change(filter, query.trim());
  }
  return (
    <main className="vedapi ad-desk">
      <header>
        <div className="ad-width ad-row">
          <Brand />
          <div className="ad-row">
            <span>{user.email}</span>
            <button type="button" disabled={busy} onClick={() => void logout()}>
              <LogOut size={17} /> Sign out
            </button>
          </div>
        </div>
      </header>
      <div className="ad-width ad-main">
        <div className="ad-row ad-heading">
          <h1>Administration</h1>
          <button
            type="button"
            onClick={() =>
              view === "applications"
                ? change(filter, name, page)
                : setRevision((current) => current + 1)
            }
          >
            <RefreshCw size={16} /> Refresh
          </button>
        </div>
        <HolidayAlerts
          revision={revision}
          refresh={() => setRevision((n) => n + 1)}
        />
        <div className="ad-metrics">
          <div>
            <span>Patients</span>
            <strong>{overview?.patients ?? "—"}</strong>
          </div>
          {(
            [
              ["Bookings", overview?.bookings, "bookings"],
              ["Intro calls", overview?.calls, "calls"],
              ["Active treatments", overview?.services, "treatments"],
            ] as const
          ).map(([label, count, key]) => (
            <button
              type="button"
              key={key}
              aria-pressed={view === key}
              onClick={() => setParams({ view: key })}
            >
              <span>
                {label}
                <ChevronRight size={17} />
              </span>
              <strong>{count ?? "—"}</strong>
            </button>
          ))}
        </div>
        <nav className="ad-nav" aria-label="Administration">
          <button
            type="button"
            aria-pressed={view === "work"}
            onClick={() => setParams({ view: "work" })}
          >
            Work queue
          </button>
          <button
            type="button"
            aria-pressed={view === "applications"}
            onClick={() => {
              setParams({});
              change("PENDING", "");
            }}
          >
            Physiotherapists
          </button>
          <button
            type="button"
            aria-pressed={view === "bookings"}
            onClick={() => setParams({ view: "bookings" })}
          >
            Bookings
          </button>
          <button
            type="button"
            aria-pressed={view === "commissions"}
            onClick={() => setParams({ view: "commissions" })}
          >
            Commissions
          </button>
          <button
            type="button"
            aria-pressed={view === "slots"}
            onClick={() => setParams({ view: "slots" })}
          >
            <CalendarDays size={17} />
            Available slots
          </button>
          <Link className="admin-link" to="/receptionist">
            Receptionist
          </Link>
        </nav>
        {view === "commissions" ? (
          <Commissions revision={revision} />
        ) : view === "work" ? (
          <WorkDesk revision={revision} />
        ) : view !== "applications" ? (
          <Operations view={view} revision={revision} />
        ) : (
          <>
            {applicant && (
              <button
                className="admin-link"
                onClick={() => change("PENDING", "")}
              >
                Back to all applications
              </button>
            )}
            <div className="ad-row ad-controls">
              <div
                className="ad-tabs"
                role="group"
                aria-label="Filter by review status"
              >
                {filters.map((status) => (
                  <button
                    type="button"
                    key={status}
                    aria-pressed={filter === status}
                    onClick={() => change(status, "")}
                  >
                    {statusName[status]}{" "}
                    {
                      overview?.[
                        status === "PENDING"
                          ? "pending"
                          : status === "VERIFIED"
                            ? "verified"
                            : "rejected"
                      ]
                    }
                  </button>
                ))}
              </div>
              <form onSubmit={search}>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  maxLength={100}
                  aria-label="Search by name"
                  placeholder="Search by name"
                />
                <button type="submit" aria-label="Search">
                  <Search size={18} />
                </button>
              </form>
            </div>
            {notice && (
              <p className="ad-notice" role="status">
                {notice}
              </p>
            )}
            {error ? (
              <p role="alert" className="admin-error">
                {error}
              </p>
            ) : !queue ? (
              <p role="status">Loading applications…</p>
            ) : !queue.total ? (
              <div className="ad-empty">
                {name
                  ? "No matching physiotherapists."
                  : filter === "PENDING"
                    ? "No applications awaiting review."
                    : "No " +
                      statusName[filter].toLowerCase() +
                      " physiotherapists."}
                {name && (
                  <button
                    type="button"
                    className="admin-link"
                    onClick={() => change(filter, "")}
                  >
                    Clear search
                  </button>
                )}
              </div>
            ) : (
              <div className="ad-grid">
                <section className="ad-list" aria-label="Physiotherapists">
                  {queue.physiotherapists.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={item.id === selected}
                      onClick={() => {
                        setSelected(item.id);
                        setNotice("");
                      }}
                    >
                      <span>
                        <strong>{item.displayName}</strong>
                        <small>
                          {item.qualification || "Qualification missing"}
                          {filter === "PENDING" &&
                            item.academicRecord?.reviewedAt &&
                            " · Academic record approved"}
                        </small>
                      </span>
                      <ChevronRight size={18} />
                    </button>
                  ))}
                  {queue.totalPages > 1 && (
                    <div className="ad-row ad-pages">
                      <button
                        type="button"
                        disabled={page === 1}
                        aria-label="Previous page"
                        onClick={() => change(filter, name, page - 1)}
                      >
                        <ArrowLeft size={16} />
                      </button>
                      <span>
                        Page {page} of {queue.totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={page === queue.totalPages}
                        aria-label="Next page"
                        onClick={() => change(filter, name, page + 1)}
                      >
                        <ArrowRight size={16} />
                      </button>
                    </div>
                  )}
                </section>
                {profile && (
                  <Application
                    key={profile.id + profile.updatedAt}
                    profile={profile}
                    done={(message) => change(filter, name, page, message)}
                  />
                )}
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
