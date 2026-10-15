import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/auth/context";
import { ApiError } from "@/api/client";
import { ScheduleView } from "@/components/ScheduleView";
import { SessionNoteForm } from "@/components/SessionNoteForm";
import {
  fetchAssignedBookings,
  fetchAssignedHomeVisits,
  runHomeVisitAction,
} from "@/schedule/api";
import {
  filterByLocalDay,
  formatLocalTime,
  sortByInstant,
  startOfLocalDay,
  type HomeVisitAction,
} from "@/schedule/logic";
import {
  createSessionNote,
  fetchSessionNotes,
  type SessionNote,
} from "@/schedule/notes-api";
import type { AssignedBooking, AssignedHomeVisit } from "@/schedule/types";

function toMessage(err: unknown): string {
  // Backend messages are user-facing operational strings (no PII, no stack).
  // Anything else gets a generic label so server details never leak.
  return err instanceof ApiError ? err.message : "Something went wrong. Please try again.";
}

export default function DashboardPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);

  // Schedule state
  const [loading, setLoading] = useState(true);
  const [fullError, setFullError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [dayOffset, setDayOffset] = useState(0);
  const [bookings, setBookings] = useState<AssignedBooking[]>([]);
  const [homeVisits, setHomeVisits] = useState<AssignedHomeVisit[]>([]);
  const [busyVisitId, setBusyVisitId] = useState<string | null>(null);

  // Session notes state
  const [notes, setNotes] = useState<SessionNote[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [showNoteForm, setShowNoteForm] = useState<string | null>(null);
  const [savingNote, setSavingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setFullError(null);
      setWarning(null);
    }
    const [b, h] = await Promise.allSettled([fetchAssignedBookings(), fetchAssignedHomeVisits()]);
    if (!silent) setLoading(false);
    const bOk = b.status === "fulfilled";
    const hOk = h.status === "fulfilled";

    setBookings(bOk ? b.value.bookings : []);
    setHomeVisits(hOk ? h.value.homeVisits : []);

    if (!bOk && !hOk) {
      setFullError(toMessage(b.reason));
    } else if (!bOk || !hOk) {
      setWarning(
        !bOk
          ? `Clinic appointments could not be loaded: ${toMessage(b.reason)}`
          : `Home visits could not be loaded: ${toMessage((h as PromiseRejectedResult).reason)}`,
      );
    } else {
      setWarning(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function onLogout() {
    setLoggingOut(true);
    await logout();
    navigate("/login", { replace: true });
    setLoggingOut(false);
  }

  async function onAction(visit: AssignedHomeVisit, action: HomeVisitAction) {
    if (busyVisitId !== null) return;
    setBusyVisitId(visit.id);
    setActionError(null);
    try {
      await runHomeVisitAction(visit.bookingId, action);
      await load(true); // silent, server-truth refresh
    } catch (err) {
      setActionError(toMessage(err));
    } finally {
      setBusyVisitId(null);
    }
  }

  // Session notes handlers
  async function loadNotes(bookingId: string) {
    setNotesLoading(true);
    setNotesError(null);
    try {
      const result = await fetchSessionNotes(bookingId, { limit: 50 });
      setNotes(result.notes);
    } catch (err) {
      setNotesError(toMessage(err));
    } finally {
      setNotesLoading(false);
    }
  }

  function closeNoteForm() {
    setShowNoteForm(null);
    setNoteError(null);
  }

  function onRetry() {
    void load();
  }

  const day = startOfLocalDay(dayOffset);
  const clinicAppointments = sortByInstant(
    filterByLocalDay(bookings, day, (b) => b.scheduledStart),
    (b) => b.scheduledStart
  );
  const dayHomeVisits = sortByInstant(
    filterByLocalDay(homeVisits, day, (hv) => hv.booking.scheduledStart),
    (hv) => hv.booking.scheduledStart
  );
  const verification = user?.physiotherapist?.verificationStatus;

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center gap-2">
              <span className="text-xl font-bold text-gray-900">PhysioFlow</span>
              <span className="hidden sm:inline text-sm text-gray-400">|</span>
              <span className="hidden sm:inline text-sm text-gray-600">Therapist Dashboard</span>
            </div>
            <nav className="flex items-center gap-3 sm:gap-6">
              <a href="#" className="text-blue-600 font-medium text-sm">Dashboard</a>
              <a href="#" className="text-gray-500 hover:text-gray-700 text-sm hidden sm:inline">Appointments</a>
              <a href="#" className="text-gray-500 hover:text-gray-700 text-sm hidden sm:inline">Patients</a>
              <button
                onClick={onLogout}
                disabled={loggingOut}
                className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-60"
              >
                {loggingOut ? "Signing out..." : "Sign out"}
              </button>
            </nav>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-gray-900">
            {user?.name ? `Welcome, ${user.name}` : "Welcome"}
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            {user?.role === "PHYSIOTHERAPIST" ? "Physiotherapist" : user?.role}
            {verification ? ` · ${verification}` : ""}
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <section className="lg:col-span-2">
            <ScheduleView
              loading={loading}
              fullError={fullError}
              warning={warning}
              actionError={actionError}
              dayOffset={dayOffset}
              onDayChange={setDayOffset}
              onRetry={onRetry}
              clinicAppointments={clinicAppointments}
              homeVisits={dayHomeVisits}
              busyVisitId={busyVisitId}
              canAct={user?.role === "PHYSIOTHERAPIST"}
              onAction={onAction}
            />

            {/* Session Notes Section */}
            {(showNoteForm || notes.length > 0) && (
              <section aria-label="Session notes" className="mt-6">
                <div className="bg-white rounded-lg border border-gray-200 shadow-sm">
                  <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
                    <h2 className="text-lg font-semibold text-gray-900">Session Notes</h2>
                    {showNoteForm ? (
                      <button
                        type="button"
                        onClick={closeNoteForm}
                        className="text-sm text-blue-600 hover:text-blue-800"
                      >
                        Cancel
                      </button>
                    ) : showNoteForm === null && (
                      <button
                        type="button"
                        onClick={() => setShowNoteForm(dayHomeVisits[0]?.id ?? "")}
                        disabled={dayHomeVisits.length === 0 || savingNote}
                        className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        Add Note
                      </button>
                    )}
                  </div>
                  <div className="p-5">
                    {noteError && (
                      <div role="alert" className="mb-4 rounded-md bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
                        {noteError}
                      </div>
                    )}

                    {showNoteForm ? (
                      <SessionNoteForm
                        onSave={async (input) => {
                          setSavingNote(true);
                          try {
                            await createSessionNote(showNoteForm!, input);
                            await loadNotes(showNoteForm!);
                            closeNoteForm();
                          } finally {
                            setSavingNote(false);
                          }
                        }}
                        onCancel={closeNoteForm}
                        disabled={savingNote}
                      />
                    ) : notesLoading ? (
                      <div className="flex justify-center py-8">
                        <div className="flex items-center gap-2 text-gray-500">
                          <svg className="animate-spin h-5 w-5 text-blue-600" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" /></svg>
                          <span className="ml-2 text-sm text-gray-600">Loading notes...</span>
                        </div>
                      </div>
                    ) : notesError ? (
                      <div role="alert" className="rounded-md bg-red-50 border border-red-200 p-4">
                        <p className="text-sm font-medium text-red-800">Could not load notes</p>
                        <p className="mt-1 text-sm text-red-700">{notesError}</p>
                        <button
                          type="button"
                          onClick={() => loadNotes(showNoteForm!)}
                          className="mt-3 rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700"
                        >
                          Try again
                        </button>
                      </div>
                    ) : notes.length === 0 ? (
                      <div className="text-center py-8">
                        <p className="text-sm font-medium text-gray-700">No notes for this visit</p>
                        <p className="mt-1 text-sm text-gray-500">Click "Add Note" to document this session</p>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {notes.map((note) => (
                          <article key={note.id} className="bg-gray-50 rounded-lg border border-gray-200 p-4">
                            <div className="flex items-start justify-between gap-3 mb-3">
                              <div>
                                <p className="text-sm font-medium text-gray-900">
                                  {formatLocalTime(note.createdAt)} on {new Date(note.createdAt).toLocaleDateString()}
                                </p>
                                <p className="text-xs text-gray-500">By {note.authorUserId.slice(0, 8)}...</p>
                              </div>
                            </div>
                            <dl className="space-y-3 text-sm text-gray-700">
                              <div>
                                <dt className="font-semibold text-gray-900">Subjective</dt>
                                <dd className="mt-1 whitespace-pre-wrap">{note.subjective}</dd>
                              </div>
                              <div>
                                <dt className="font-semibold text-gray-900">Objective</dt>
                                <dd className="mt-1 whitespace-pre-wrap">{note.objective}</dd>
                              </div>
                              <div>
                                <dt className="font-semibold text-gray-900">Assessment</dt>
                                <dd className="mt-1 whitespace-pre-wrap">{note.assessment}</dd>
                              </div>
                              <div>
                                <dt className="font-semibold text-gray-900">Plan</dt>
                                <dd className="mt-1 whitespace-pre-wrap">{note.plan}</dd>
                              </div>
                            </dl>
                          </article>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            )}
          </section>

          {/* Account panel */}
          <aside>
            <div className="bg-white rounded-lg border border-gray-200 shadow-sm">
              <div className="px-5 py-4 border-b border-gray-200">
                <h2 className="text-lg font-semibold text-gray-900">Account</h2>
              </div>
              <dl className="divide-y divide-gray-100 text-sm">
                <div className="px-5 py-3">
                  <dt className="text-gray-500">Name</dt>
                  <dd className="text-gray-900 font-medium">{user?.name ?? "—"}</dd>
                </div>
                <div className="px-5 py-3">
                  <dt className="text-gray-500">Email</dt>
                  <dd className="text-gray-900 break-all">{user?.email ?? "—"}</dd>
                </div>
                <div className="px-5 py-3">
                  <dt className="text-gray-500">Role</dt>
                  <dd className="text-gray-900">{user?.role ?? "—"}</dd>
                </div>
                <div className="px-5 py-3">
                  <dt className="text-gray-500">Verification</dt>
                  <dd className="text-gray-900">{verification ?? "—"}</dd>
                </div>
              </dl>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
