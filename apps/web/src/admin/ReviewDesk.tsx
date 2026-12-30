import { useEffect, useState, type FormEvent } from "react";
import {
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
    const params = new URLSearchParams({
      verificationStatus: filter,
      page: String(page),
      limit: "12",
      name,
    });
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
  }, [filter, name, page, revision]);
  const profile = queue?.physiotherapists.find((item) => item.id === selected);
  function change(status: Status, search: string, next = 1, feedback = "") {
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
          <button type="button" onClick={() => change(filter, name, page)}>
            <RefreshCw size={16} /> Refresh
          </button>
        </div>
        <dl className="ad-metrics">
          {(
            [
              ["Patients", overview?.patients],
              ["Bookings", overview?.bookings],
              ["Intro calls", overview?.calls],
              ["Active treatments", overview?.services],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value ?? "—"}</dd>
            </div>
          ))}
        </dl>
        <h2>Physiotherapists</h2>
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
                key={profile.id}
                profile={profile}
                done={(message) => change(filter, name, page, message)}
              />
            )}
          </div>
        )}
      </div>
    </main>
  );
}
