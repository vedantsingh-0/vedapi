import { useEffect, useState, type FormEvent } from "react";
import { ChevronDown, Download } from "lucide-react";
import { api, ApiError } from "@/api/client";
import { dateLabel, time, visitName, type Booking } from "./schedule";
import "./commissions.css";

type Entry = {
  version: number;
  kind: "FEE" | "PAYMENT" | "REVERSAL";
  amountPaise: number;
  actorId: string;
  method: string | null;
  reference: string | null;
  reason: string | null;
  reverses: number | null;
  createdAt: string;
};
type Visit = Pick<
  Booking,
  "id" | "status" | "scheduledStart" | "physiotherapist" | "visitType"
> & {
  patientId: string;
  fee: number | null;
  commission?: number | null;
  paid?: number;
  due?: number | null;
  entries?: Entry[];
  version: number;
};
type Result = { items: Visit[]; more: boolean };
const format = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const money = (paise?: number | null) =>
  paise == null ? "—" : format.format(paise / 100);
const errorText = (e: unknown) =>
  e instanceof ApiError
    ? e.message
    : "Could not confirm the change. Refresh before retrying.";
const endpoint = "/api/visit-fees";
function amount(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
function csvCell(value: string) {
  // Quotes alone do not prevent Excel from evaluating formulas.
  const text = /^[\s\u0000-\u001f]*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + text.replace(/"/g, '""') + '"';
}
export function commissionCsv(items: Visit[]) {
  const rows = [
    [
      "Visit date (IST)",
      "Booking ID",
      "Patient ID",
      "Physiotherapist",
      "Final fee (INR)",
      "Vedapi 20% (INR)",
      "Received (INR)",
      "Due (INR)",
      "Status",
    ],
  ];
  const value = (x?: number | null) => (x == null ? "" : (x / 100).toFixed(2));
  for (const visit of items) {
    rows.push([
      dateLabel(visit.scheduledStart),
      visit.id,
      visit.patientId,
      visit.physiotherapist.displayName,
      value(visit.fee),
      value(visit.commission),
      value(visit.paid),
      value(visit.due),
      visit.fee == null ? "Fee pending" : visit.due === 0 ? "Paid" : "Due",
    ]);
  }
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}
function VisitRow({
  visit,
  reception,
  reload,
}: {
  visit: Visit;
  reception: boolean;
  reload: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [method, setMethod] = useState("UPI");
  const [reverse, setReverse] = useState<number>();
  const complete = visit.status === "COMPLETED";
  const pending = visit.fee === null;
  const due = visit.due ?? 0;
  const entries = visit.entries ?? [];
  const canSetFee = !reception || pending;
  async function save(e: FormEvent<HTMLFormElement>, kind: Entry["kind"]) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    const reason = String(data.get("reason") ?? "").trim();
    const reference = String(data.get("reference") ?? "").trim();
    const paise = amount(String(data.get("amount") ?? ""));
    const body =
      kind === "FEE"
        ? { kind, amount: paise, reason: reason || undefined }
        : kind === "PAYMENT"
          ? { kind, amount: paise, method, reference: reference || undefined }
          : { kind, reason, reverses: reverse };
    setBusy(true);
    setError("");
    try {
      await api.post(endpoint + "/" + encodeURIComponent(visit.id), {
        ...body,
        version: visit.version,
      });
      reload(
        kind === "PAYMENT"
          ? "Commission received."
          : kind === "FEE"
            ? "Visit fee saved."
            : "Payment reversed.",
      );
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  return (
    <details className="ad-entry">
      <summary>
        <div>
          <strong>{dateLabel(visit.scheduledStart)}</strong>
          <small>
            {time(visit.scheduledStart)} · {visitName(visit.visitType)}
          </small>
        </div>
        <div>
          <strong>{visit.physiotherapist.displayName}</strong>
          <small>Patient {visit.patientId}</small>
        </div>
        <span className={"ad-state" + (pending || due ? " ad-awaiting" : "")}>
          {pending
            ? "Fee pending"
            : !complete
              ? money(visit.fee)
              : due
                ? money(due) + " due"
                : "Paid"}
        </span>
        <ChevronDown size={18} />
      </summary>
      <div className="ad-entry-body">
        <p>
          Booking {visit.id} · {complete ? "Completed" : "Upcoming"}
        </p>
        <dl className="vc-values">
          <div>
            <dt>Visit fee</dt>
            <dd>{money(visit.fee)}</dd>
          </div>
          {complete && !reception && (
            <>
              <div>
                <dt>Vedapi 20%</dt>
                <dd>{money(visit.commission)}</dd>
              </div>
              <div>
                <dt>Received</dt>
                <dd>{money(visit.paid)}</dd>
              </div>
              <div>
                <dt>Due</dt>
                <dd>{money(visit.due)}</dd>
              </div>
            </>
          )}
        </dl>
        {canSetFee && (
          <form className="ad-filters" onSubmit={(e) => void save(e, "FEE")}>
            <label>
              Final visit fee (₹)
              <input
                name="amount"
                inputMode="decimal"
                required
                pattern="[0-9]{1,7}([.][0-9]{1,2})?"
                defaultValue={pending ? "" : String((visit.fee ?? 0) / 100)}
              />
            </label>
            {!pending && (
              <label>
                Reason for change
                <input name="reason" minLength={3} maxLength={240} required />
              </label>
            )}
            <button disabled={busy}>
              {pending ? "Save fee" : "Correct fee"}
            </button>
          </form>
        )}
        {complete && !reception && due > 0 && (
          <form
            className="ad-filters"
            onSubmit={(e) => void save(e, "PAYMENT")}
          >
            <label>
              Commission received (₹)
              <input
                name="amount"
                inputMode="decimal"
                pattern="[0-9]{1,7}([.][0-9]{1,2})?"
                required
              />
            </label>
            <label>
              Method
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value)}
              >
                <option>UPI</option>
                <option value="CASH">Cash</option>
              </select>
            </label>
            {method === "UPI" && (
              <label>
                UPI reference
                <input name="reference" required minLength={3} maxLength={80} />
              </label>
            )}
            <button disabled={busy}>Record payment</button>
          </form>
        )}
        {error && (
          <p role="alert" className="admin-error">
            {error}
          </p>
        )}
        {entries.length > 0 && (
          <div className="ad-history">
            <h3>History · India time</h3>
            <ul>
              {entries.map((entry) => (
                <li key={entry.version}>
                  {dateLabel(entry.createdAt)} · {time(entry.createdAt)} ·{" "}
                  {entry.kind === "FEE"
                    ? "Fee"
                    : entry.kind === "PAYMENT"
                      ? entry.method + " received"
                      : "Reversal of #" + entry.reverses}{" "}
                  · {money(entry.amountPaise)}
                  {entry.reference && " · " + entry.reference}
                  {entry.reason && " · " + entry.reason}
                  <small>
                    Entry #{entry.version} · Staff {entry.actorId}
                  </small>
                  {entry.kind === "PAYMENT" &&
                    !entries.some((x) => x.reverses === entry.version) &&
                    (reverse === entry.version ? (
                      <form
                        className="ad-filters"
                        onSubmit={(e) => void save(e, "REVERSAL")}
                      >
                        <label>
                          Reason for reversal
                          <input
                            name="reason"
                            required
                            minLength={3}
                            maxLength={240}
                          />
                        </label>
                        <button disabled={busy}>Confirm reversal</button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setReverse(undefined)}
                        >
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <button
                        className="admin-link"
                        disabled={busy}
                        onClick={() => setReverse(entry.version)}
                      >
                        Reverse payment
                      </button>
                    ))}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}
export function Commissions({
  revision,
  reception = false,
}: {
  revision: number;
  reception?: boolean;
}) {
  const [view, setView] = useState(reception ? "upcoming" : "completed");
  const [search, setSearch] = useState("");
  const [month, setMonth] = useState("");
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<Result>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const query = new URLSearchParams({
    view,
    ...(search && { search }),
    ...(month && { month }),
  }).toString();
  useEffect(() => {
    let active = true;
    setData(undefined);
    setError("");
    void api
      .get<Result>(endpoint + "?" + query + "&page=" + page)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((e) => {
        if (active) setError(errorText(e));
      });
    return () => {
      active = false;
    };
  }, [query, page, reload, revision]);
  async function download() {
    setExporting(true);
    setError("");
    try {
      const result = await api.get<Result>(
        endpoint + "?" + query + "&export=csv",
      );
      const url = URL.createObjectURL(
        new Blob([commissionCsv(result.items)], {
          type: "text/csv;charset=utf-8",
        }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "vedapi-commissions-" + (month || "all") + ".csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setExporting(false);
    }
  }
  const items = data?.items ?? [];
  const total = (field: "commission" | "paid" | "due") =>
    money(items.reduce((sum, row) => sum + (row[field] ?? 0), 0));
  return (
    <section className="vc-ledger">
      <div className="ad-row">
        <h2>{reception ? "Visit fees" : "Commissions"}</h2>
        {!reception && (
          <div className="ad-tabs">
            <button
              aria-pressed={view === "completed"}
              onClick={() => {
                setPage(1);
                setView("completed");
              }}
            >
              Completed visits
            </button>
            <button
              aria-pressed={view === "upcoming"}
              onClick={() => {
                setPage(1);
                setView("upcoming");
              }}
            >
              Upcoming fees
            </button>
          </div>
        )}
      </div>
      <form
        className="ad-filters"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          setPage(1);
          setSearch(String(form.get("search") ?? "").trim());
          setMonth(String(form.get("month") ?? ""));
          setNotice("");
          setReload((x) => x + 1);
        }}
      >
        <label>
          Physio, patient ID or booking ID
          <input name="search" type="search" maxLength={100} />
        </label>
        <label>
          Visit month (IST)
          <input name="month" type="month" min="2000-01" max="2099-12" />
        </label>
        <button>Apply filters</button>
        {view === "completed" && (
          <button
            type="button"
            disabled={exporting || !items.length}
            onClick={() => void download()}
          >
            <Download size={15} /> Export CSV
          </button>
        )}
      </form>
      {notice && (
        <p role="status" className="ad-notice">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="admin-error">
          {error}
        </p>
      )}
      {!data && !error && <p role="status">Loading visits…</p>}
      {data && !items.length && <p className="ad-empty">No matching visits.</p>}
      {view === "completed" && items.length > 0 && (
        <>
          <p>
            Page totals · {items.filter((x) => x.fee === null).length} visits
            awaiting fees
          </p>
          <dl className="vc-values">
            <div>
              <dt>Commission</dt>
              <dd>{total("commission")}</dd>
            </div>
            <div>
              <dt>Received</dt>
              <dd>{total("paid")}</dd>
            </div>
            <div>
              <dt>Due</dt>
              <dd>{total("due")}</dd>
            </div>
          </dl>
        </>
      )}
      <div className="ad-entries">
        {items.map((visit) => (
          <VisitRow
            key={visit.id}
            visit={visit}
            reception={reception}
            reload={(message) => {
              setNotice(message);
              setReload((x) => x + 1);
            }}
          />
        ))}
      </div>
      {data && (page > 1 || data.more) && (
        <div className="ad-row ad-pages">
          <button disabled={page === 1} onClick={() => setPage((x) => x - 1)}>
            Previous
          </button>
          <span>Page {page}</span>
          <button disabled={!data.more} onClick={() => setPage((x) => x + 1)}>
            Next
          </button>
        </div>
      )}
    </section>
  );
}
