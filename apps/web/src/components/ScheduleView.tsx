import { useRunningLate, usePastStart } from "@/visits/useRunningLate";
import type { AssignedBooking, AssignedHomeVisit } from "@/schedule/types";
import {
  availableHomeVisitActions,
  canReportMissedVisit,
  describeDay,
  formatLocalTime,
  type HomeVisitAction,
} from "@/schedule/logic";
import { Loading } from "@/components/ProtectedRoute";

/**
 * Presentational daily-schedule view (pure props -> markup; unit-tested via
 * react-dom/server). All data shown comes from the backend responses - nothing
 * is fabricated. Lifecycle actions are rendered only when:
 *  - the signed-in user can act (PHYSIOTHERAPIST - route enforces server-side),
 *  - the visit status allows them (mirrors backend VALID_TRANSITIONS), and
 *  - no other action is currently in flight (duplicate-submit guard).
 *
 * Assigned clinic bookings are display-only: the backend only routes
 * accept/decline for REQUESTED bookings, so no physio action applies here.
 */

export interface ScheduleViewProps {
  loading: boolean;
  /** Both data sources failed -> full error panel. */
  fullError: string | null;
  /** Exactly one data source failed -> warning banner + the other list. */
  warning: string | null;
  /** Last lifecycle action failed -> alert banner (server message, no PII). */
  actionError: string | null;
  dayOffset: number;
  onDayChange: (offsetDays: number) => void;
  onRetry: () => void;
  clinicAppointments: AssignedBooking[];
  homeVisits: AssignedHomeVisit[];
  /** ID of the home visit with an in-flight action; null = idle. */
  busyVisitId: string | null;
  canAct: boolean;
  onAction: (visit: AssignedHomeVisit, action: HomeVisitAction) => void;
}

function statusBadge(status: string): string {
  const map: Record<string, string> = {
    REQUESTED: "bg-gray-100 text-gray-700",
    ACCEPTED: "bg-blue-100 text-blue-700",
    CONFIRMED: "bg-green-100 text-green-700",
    RESCHEDULED: "bg-purple-100 text-purple-700",
    ASSIGNED: "bg-blue-100 text-blue-700",
    ON_THE_WAY: "bg-sky-100 text-sky-700",
    ARRIVED: "bg-amber-100 text-amber-800",
    IN_SESSION: "bg-indigo-100 text-indigo-700",
    COMPLETED: "bg-green-100 text-green-700",
    NO_SHOW: "bg-orange-100 text-orange-700",
    CANCELLED: "bg-red-100 text-red-700",
    DECLINED: "bg-red-100 text-red-700",
    EXPIRED: "bg-gray-100 text-gray-500",
  };
  return map[status] ?? "bg-gray-100 text-gray-700";
}

function StatusBadge({ status, start }: { status: string; start?: string }) {
  const late = useRunningLate(status, start ?? "", !!start);
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${late ? "bg-amber-100 text-amber-800" : statusBadge(status)}`}>
      {late ? "Running late" : status.replace(/_/g, " ")}
    </span>
  );
}

function VisitActions({ visit, busyVisitId, onAction }: {
  visit: AssignedHomeVisit;
  busyVisitId: string | null;
  onAction: ScheduleViewProps["onAction"];
}) {
  const eligible = canReportMissedVisit(visit.status, visit.booking.status);
  const pastStart = usePastStart(visit.booking.scheduledStart, eligible);
  const actions = availableHomeVisitActions(visit.status, pastStart);
  if (!actions.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {actions.map((action) => (
        <button
          key={action.slug}
          type="button"
          disabled={busyVisitId !== null}
          onClick={() => {
            if (action.slug === "no-show" && !window.confirm(
              "Mark this visit as a no-show? This releases the slot and stops location sharing.",
            )) return;
            onAction(visit, action);
          }}
          className={action.slug === "on-the-way" || action.slug === "no-show"
            ? "rounded-md border border-blue-600 px-3 py-1.5 text-sm font-medium text-blue-700 disabled:opacity-60"
            : "rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed"}
        >
          {busyVisitId === visit.id ? "Working..." : action.label}
        </button>
      ))}
    </div>
  );
}

function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-8">
      <div className="h-10 w-10 rounded-full bg-gray-100 flex items-center justify-center mb-3 text-lg">
        <span aria-hidden="true">&#128197;</span>
      </div>
      <p className="text-sm font-medium text-gray-700">{title}</p>
      <p className="mt-1 text-sm text-gray-500 max-w-sm">{hint}</p>
    </div>
  );
}

export function ScheduleView({
  loading,
  fullError,
  warning,
  actionError,
  dayOffset,
  onDayChange,
  onRetry,
  clinicAppointments,
  homeVisits,
  busyVisitId,
  canAct,
  onAction,
}: ScheduleViewProps) {
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() + dayOffset);
  const dayLabel = describeDay(day, dayOffset);

  return (
    <div className="bg-white rounded-lg border border-gray-200 shadow-sm">
      {/* Header + day navigation */}
      <div className="px-5 py-4 border-b border-gray-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Daily schedule</h2>
          <p className="text-sm text-gray-500">{dayLabel}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onDayChange(dayOffset - 1)}
            disabled={loading}
            aria-label="Previous day"
            className="rounded-md border border-gray-300 px-2.5 py-1.5 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50"
          >
            &larr;
          </button>
          <button
            type="button"
            onClick={() => onDayChange(0)}
            disabled={loading}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => onDayChange(dayOffset + 1)}
            disabled={loading}
            aria-label="Next day"
            className="rounded-md border border-gray-300 px-2.5 py-1.5 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50"
          >
            &rarr;
          </button>
          <button
            type="button"
            onClick={onRetry}
            disabled={loading}
            className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            Refresh
          </button>
        </div>
      </div>

      <div className="p-5">
        {loading ? (
          <Loading label="Loading schedule..." />
        ) : fullError ? (
          <div role="alert" className="rounded-md bg-red-50 border border-red-200 p-5">
            <p className="text-sm font-medium text-red-800">Could not load your schedule</p>
            <p className="mt-1 text-sm text-red-700">{fullError}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-3 rounded-md bg-red-600 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-red-700"
            >
              Try again
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            {warning && (
              <div role="status" className="rounded-md bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
                {warning}
              </div>
            )}
            {actionError && (
              <div role="alert" className="rounded-md bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
                {actionError}
              </div>
            )}

            {/* Clinic appointments (display-only) */}
            <section aria-label="Clinic appointments">
              <h3 className="text-sm font-semibold text-gray-900 uppercase tracking-wide mb-3">
                Clinic appointments
              </h3>
              {clinicAppointments.length === 0 ? (
                <EmptyState
                  title="No clinic appointments for this day"
                  hint="Assigned clinic visits will appear here once scheduled."
                />
              ) : (
                <ul className="divide-y divide-gray-100 border border-gray-100 rounded-md">
                  {clinicAppointments.map((b) => (
                    <li key={b.id} className="p-4 flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-gray-900">
                          {formatLocalTime(b.scheduledStart)} &ndash;{" "}
                          {b.service?.name ?? "Appointment"}
                        </p>
                        <p className="mt-1 text-sm text-gray-700">
                          {b.patient
                            ? `${b.patient.firstName} ${b.patient.lastName}`
                            : "Patient"}
                          {b.patient?.phone ? ` &middot; ${b.patient.phone}` : ""}
                        </p>
                        <p className="mt-0.5 text-xs text-gray-500">
                          {b.durationMinutes} min
                          {b.visitType === "HOME_VISIT" ? " &middot; Home visit" : " &middot; Clinic visit"}
                        </p>
                      </div>
                      <StatusBadge status={b.status} />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Home visits (with lifecycle actions) */}
            <section aria-label="Home visits">
              <h3 className="text-sm font-semibold text-gray-900 uppercase tracking-wide mb-3">
                Home visits
              </h3>
              {homeVisits.length === 0 ? (
                <EmptyState
                  title="No home visits for this day"
                  hint="Assigned home visits will appear here once scheduled."
                />
              ) : (
                <ul className="divide-y divide-gray-100 border border-gray-100 rounded-md">
                  {homeVisits.map((hv) => {
                    return (
                      <li key={hv.id} className="p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="text-sm font-semibold text-gray-900">
                              {formatLocalTime(hv.booking.scheduledStart)} &ndash;{" "}
                              {hv.booking.service.name}
                            </p>
                            <p className="mt-1 text-sm text-gray-700">
                              {hv.booking.patient.firstName} {hv.booking.patient.lastName}
                              {hv.booking.patient.phone ? ` &middot; ${hv.booking.patient.phone}` : ""}
                            </p>
                            {hv.booking.patientAddress && (
                              <p className="mt-0.5 text-xs text-gray-500">
                                {hv.booking.patientAddress.addressLine1}, {hv.booking.patientAddress.city}
                              </p>
                            )}
                            <p className="mt-0.5 text-xs text-gray-500">
                              {hv.booking.durationMinutes} min &middot; Home visit
                            </p>
                          </div>
                          <StatusBadge status={hv.status} start={hv.booking.scheduledStart} />
                        </div>
                        {canAct && (
                          <VisitActions visit={hv} busyVisitId={busyVisitId} onAction={onAction} />
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
