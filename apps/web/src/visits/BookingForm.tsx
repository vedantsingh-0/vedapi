import { visitPrice, clinicPrice, priceNote } from "@/intro/api";
import { useEffect, useState, useRef, type FormEvent } from "react";
import {
  type saveAddress,
  indiaDate,
  startInstant,
  formatVisit,
  errorMessage,
  minutesFor,
  clinicText,
  type Selection,
  type Provider,
  type Service,
} from "./api";
import type { ScheduleAddress } from "@/schedule/types";

import { addressText, type PatientGateway } from "@/patient/gateway";
import {
  ArrowRight,
  CalendarDays,
  Check,
  Clock3,
  MapPin,
  Plus,
  Pencil,
  Search,
  Hospital,
  House,
  LocateFixed,
} from "lucide-react";
import { currentPosition, lookupArea, type Area } from "./location";
import "./booking.css";
const pilotLocalities = [
  "Nagwa",
  "Bhulanpur",
  "DLW",
  "Chitaipur",
  "Manduadih",
  "Mahmoorganj",
];

export function AddressForm({
  demo = false,
  initial,
  onAdd,
  busy,
  onClose,
}: {
  initial?: ScheduleAddress;
  demo?: boolean;
  onAdd: (data: Parameters<typeof saveAddress>[1]) => void;
  busy: boolean;
  onClose: () => void;
}) {
  const [pin, setPin] = useState(
    initial?.latitude != null && initial.longitude != null
      ? { latitude: initial.latitude, longitude: initial.longitude }
      : null,
  );
  const [pinMessage, setPinMessage] = useState("");
  const [locating, setLocating] = useState(false);
  const [suggestion, setSuggestion] = useState<Area | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function locate(withArea: boolean) {
    if (locating || busy) return;
    setSuggestion(null);
    if (demo) {
      setPin({ latitude: 25.28, longitude: 82.99 });
      setPinMessage(
        "Sample pin added. The demo does not access your device location.",
      );
      return;
    }
    const request = new AbortController();
    pending.current = request;
    setLocating(true);
    setPinMessage("Finding your current position…");
    try {
      const position = await currentPosition();
      if (request.signal.aborted) return;
      setPin(position);
      setPinMessage("Pin ready. Save only if you’re at the visit address.");
      if (!withArea) return;
      setPinMessage("Looking up your area…");
      const area = await lookupArea(position, request.signal).catch(() => null);
      if (request.signal.aborted) return;
      setSuggestion(area);
      setPinMessage(
        area
          ? "Check the suggested details before applying them. Enter your house number and street yourself."
          : "Pin ready. We couldn’t look up your area. Enter it manually.",
      );
    } catch (error) {
      if (!request.signal.aborted) {
        setPinMessage(
          error instanceof Error
            ? error.message
            : "Couldn’t locate you. Enter your address manually.",
        );
      }
    } finally {
      if (!request.signal.aborted) setLocating(false);
    }
  }
  function applyArea() {
    if (!suggestion || busy) return;
    for (const [key, value] of Object.entries(suggestion)) {
      const input = form.current?.elements.namedItem(key);
      if (input instanceof HTMLInputElement && value) input.value = value;
    }
    setSuggestion(null);
    setPinMessage(
      "Check your locality and PIN. Nothing is saved until you select Save address.",
    );
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (locating || busy) return;
    const data = new FormData(e.currentTarget);
    const read = (name: string) => String(data.get(name) ?? "").trim();
    onAdd({
      label: read("label"),
      addressLine2: read("landmark") || null,
      latitude: pin?.latitude ?? null,
      longitude: pin?.longitude ?? null,
      addressLine1: read("street"),
      locality: read("area"),
      postalCode: read("pin"),
      city: read("city"),
      state: read("state"),
    });
  }
  return (
    <form ref={form} className="v-form" onSubmit={submit}>
      <h2>{initial ? "Edit address" : "Add a visit address"}</h2>
      <div className="vb-pin">
        <button
          type="button"
          className="text-link"
          disabled={locating || busy}
          onClick={() => void locate(false)}
        >
          <LocateFixed />
          {demo
            ? "Use a sample pin"
            : pin
              ? "Update location pin"
              : "Use my current location"}
        </button>
        {pin && (
          <button
            type="button"
            className="text-link"
            disabled={locating || busy}
            onClick={() => {
              setPin(null);
              setPinMessage("");
              setSuggestion(null);
            }}
          >
            Remove pin
          </button>
        )}
        <p role="status">
          {pinMessage ||
            (pin
              ? "Location saved with this address."
              : "Optional. A pin helps the physiotherapist find this address.")}
        </p>
        {!demo && (
          <>
            <button
              type="button"
              className="text-link"
              aria-describedby="lookup-privacy"
              disabled={locating || busy}
              onClick={() => void locate(true)}
            >
              <MapPin /> Fetch my area and PIN
            </button>
            <p id="lookup-privacy">
              This optional lookup sends your approximate location and IP
              address to BigDataCloud. It uses them to improve IP location
              estimates. Use the pin alone to skip this.
            </p>
          </>
        )}
        {suggestion && (
          <div className="vb-suggestion">
            <strong>
              {[
                suggestion.area,
                suggestion.city,
                suggestion.state,
                suggestion.pin,
              ]
                .filter(Boolean)
                .join(", ")}
            </strong>
            <div className="vb-address-actions">
              <button
                type="button"
                className="text-link"
                disabled={busy}
                onClick={applyArea}
              >
                Use these details
              </button>
              <button
                type="button"
                className="text-link"
                disabled={busy}
                onClick={() => {
                  setSuggestion(null);
                  setPinMessage("Pin ready. Enter your address manually.");
                }}
              >
                Keep my address
              </button>
            </div>
          </div>
        )}
      </div>
      <label>
        Address label
        <select name="label" defaultValue={initial?.label ?? "Home"}>
          {[
            ...new Set([
              "Home",
              "Work",
              "Other",
              ...(initial ? [initial.label] : []),
            ]),
          ].map((label) => (
            <option key={label}>{label}</option>
          ))}
        </select>
      </label>
      <label>
        House number and street
        <input
          name="street"
          defaultValue={initial?.addressLine1 ?? ""}
          autoComplete="address-line1"
          maxLength={200}
          required
          pattern=".*\S.*"
        />
      </label>
      <label>
        Landmark or entrance (optional)
        <input
          name="landmark"
          defaultValue={initial?.addressLine2 ?? ""}
          maxLength={200}
          placeholder="Flat, floor, gate or nearby landmark"
        />
      </label>
      <div className="pair">
        <label>
          Locality
          <input
            name="area"
            defaultValue={initial?.locality ?? ""}
            autoComplete="address-level3"
            list="vedapi-localities"
            aria-describedby="locality-hint"
            placeholder="e.g. Nagwa"
            maxLength={100}
            required
            pattern=".*\S.*"
          />
          <datalist id="vedapi-localities">
            {pilotLocalities.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </label>
        <label>
          PIN code
          <input
            name="pin"
            defaultValue={initial?.postalCode ?? ""}
            autoComplete="postal-code"
            inputMode="numeric"
            required
            pattern="[1-9][0-9]{5}"
            maxLength={6}
          />
        </label>
      </div>
      <p id="locality-hint" className="vb-locality-hint">
        For Varanasi home visits, enter the neighbourhood in Locality:{" "}
        {pilotLocalities.join(", ")}. A street name or PIN alone won’t work.
      </p>
      <div className="pair">
        <label>
          City
          <input
            name="city"
            defaultValue={
              initial?.city || import.meta.env.VITE_PILOT_CITY || "Varanasi"
            }
            maxLength={100}
            required
            pattern=".*\S.*"
          />
        </label>
        <label>
          State
          <input
            name="state"
            defaultValue={
              initial?.state ||
              import.meta.env.VITE_PILOT_STATE ||
              "Uttar Pradesh"
            }
            maxLength={100}
            required
            pattern=".*\S.*"
          />
        </label>
      </div>
      <div className="v-actions">
        <button disabled={busy || locating} className="primary">
          {busy ? "Saving…" : "Save address"}
        </button>
        <button
          type="button"
          disabled={busy}
          className="text-link"
          onClick={onClose}
        >
          Back
        </button>
      </div>
    </form>
  );
}
export function CoverageNotice({
  outsideCoverage,
  locality,
}: {
  outsideCoverage: boolean;
  locality?: string | null;
}) {
  return outsideCoverage ? (
    <p className="v-error" role="status">
      <strong>Coming soon.</strong> Home visits are not yet available at this
      address.
      {locality && (
        <>
          {" "}
          Locality: <strong>{locality}</strong>.
        </>
      )}{" "}
      Check the locality, choose another address or book a clinic visit.
    </p>
  ) : null;
}

export default function BookingForm({
  demo = false,
  patientId,
  onBooked,
  gateway,
  previous,
  lockedAddressIds = [],
}: {
  patientId: string;
  gateway: PatientGateway;
  lockedAddressIds?: string[];
  demo?: boolean;
  previous?: { serviceId: string; addressId?: string; clinic?: boolean };
  onBooked: (id: string) => void;
}) {
  const {
    services,
    addresses,
    findProviders,
    saveAddress,
    updateAddress,
    requestVisit,
  } = gateway;
  const [list, setList] = useState<Service[]>([]);
  const [saved, setSaved] = useState<ScheduleAddress[]>([]);
  const [f, setF] = useState<Selection>({
    clinic: previous?.clinic ?? false,
    serviceId: "",
    patientAddressId: "",
    date: indiaDate(Date.now() + 86400000),
    startTime: demo ? "10:30" : "10:00",
  });
  const clinic = !!f.clinic;
  const durationMinutes = minutesFor(f);
  const [addressForm, setAddressForm] = useState<
    "add" | ScheduleAddress | null
  >(null);
  const editing = addressForm === "add" ? null : addressForm;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [results, setResults] = useState<{
    providers: Provider[];
    totalPages: number;
    page: number;
  } | null>(null);
  const alternatives =
    results && !results.providers.length
      ? (gateway.availableTimes?.(f) ?? [])
      : [];
  const selectedAddress = saved.find((a) => a.id === f.patientAddressId);
  const outsideCoverage =
    !clinic && selectedAddress?.homeVisitSupported === false;
  const resultSection = useRef<HTMLElement>(null);
  useEffect(() => {
    if (results) resultSection.current?.focus();
  }, [results]);
  const [chosen, setChosen] = useState<Provider | null>(null);
  const requestKey = useRef("");
  const lastProvider = useRef("");
  useEffect(() => {
    let active = true;
    setError("");
    Promise.all([
      services(clinic),
      clinic
        ? Promise.resolve({ patient: { addresses: [] as ScheduleAddress[] } })
        : addresses(patientId),
    ])
      .then(([s, a]) => {
        if (!active) return;
        setList(s.services);
        setSaved(a.patient.addresses);
        setF((prev) => ({
          ...prev,
          serviceId:
            s.services.find((x) => x.id === previous?.serviceId)?.id ??
            s.services[0]?.id ??
            "",
          patientAddressId:
            a.patient.addresses.find((x) => x.id === previous?.addressId)?.id ??
            a.patient.addresses[0]?.id ??
            "",
        }));
        setLoaded(true);
      })
      .catch((e) => {
        if (active) setError(errorMessage(e));
      });
    return () => {
      active = false;
    };
  }, [patientId, retry, services, addresses, previous, clinic]);
  async function add(data: Parameters<typeof saveAddress>[1]) {
    setBusy(true);
    setError("");
    try {
      const address = editing
        ? await updateAddress(patientId, editing.id, data)
        : (await saveAddress(patientId, data)).address;
      setSaved((s) =>
        editing
          ? s.map((a) => (a.id === address.id ? address : a))
          : [...s, address],
      );
      change({ patientAddressId: address.id });
      setAddressForm(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  function change(next: Partial<Selection>) {
    requestKey.current = "";
    setF({ ...f, ...next });
    setError("");
    setResults(null);
    setChosen(null);
  }
  async function search(page = 1, selection = f) {
    if (outsideCoverage) return;
    setError("");
    setResults(null);
    if (
      Date.parse(startInstant(selection.date, selection.startTime)) <=
      Date.now()
    ) {
      setError("Choose a future time in India.");
      return;
    }
    setBusy(true);
    try {
      setResults({ ...(await findProviders(selection, page)), page });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (!chosen || busy) return;
    if (Date.parse(startInstant(f.date, f.startTime)) <= Date.now()) {
      setError("Choose a future time in India.");
      setChosen(null);
      setResults(null);
      return;
    }
    setError("");
    setBusy(true);
    try {
      const { booking } = await requestVisit(f, chosen.id, requestKey.current);
      onBooked(booking.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  if (!loaded)
    return error ? (
      <div role="alert">
        {error}{" "}
        <button className="text-link" onClick={() => setRetry((n) => n + 1)}>
          Retry
        </button>
      </div>
    ) : (
      <p role="status">Loading your visit options…</p>
    );

  return (
    <>
      {!addressForm && !chosen && (
        <div className="vb-options" role="group" aria-label="Visit type">
          {([false, true] as const).map((v) => (
            <button
              type="button"
              key={String(v)}
              disabled={busy}
              aria-pressed={clinic === v}
              onClick={() => {
                if (v === clinic) return;
                setLoaded(false);
                change({ clinic: v, serviceId: "", patientAddressId: "" });
              }}
            >
              {v ? <Hospital /> : <House />}
              <span>
                <strong>{v ? "At a clinic" : "At home"}</strong>
                <small>From {v ? "₹400" : "₹600"}</small>
              </span>
              {v === clinic && <Check className="vb-check" />}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p className="v-error" role="alert">
          {error}
        </p>
      )}
      {addressForm ? (
        <AddressForm
          initial={editing ?? undefined}
          demo={demo}
          busy={busy}
          onAdd={add}
          onClose={() => {
            setError("");
            setAddressForm(null);
          }}
        />
      ) : chosen ? (
        <div className="v-form">
          <h2>Review your request</h2>
          <h3>{chosen.displayName}</h3>
          <p>
            {list.find((s) => s.id === f.serviceId)?.name} · {durationMinutes}{" "}
            minutes
          </p>
          <p className="pt-inline">
            <CalendarDays />
            {formatVisit(startInstant(f.date, f.startTime))} IST
          </p>
          <p className="pt-inline">
            <MapPin />
            {clinic
              ? clinicText(chosen.clinic)
              : addressText(saved.find((a) => a.id === f.patientAddressId)!)}
          </p>
          <p>
            <strong>{clinic ? clinicPrice : visitPrice}.</strong> {priceNote}
          </p>
          <p>
            Your visit is not confirmed until the physiotherapist accepts. No
            payment is collected here.
          </p>
          <div className="v-actions">
            <button
              className="primary"
              onClick={() => void submit()}
              disabled={busy}
            >
              <Check /> {busy ? "Sending…" : "Request visit"}
            </button>
            <button
              className="text-link"
              disabled={busy}
              onClick={() => {
                setChosen(null);
                setError("");
              }}
            >
              Change selection
            </button>
          </div>
        </div>
      ) : (
        <>
          <form
            className="v-form"
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <h2>{clinic ? "Clinic appointment" : "Visit details"}</h2>
            <fieldset className="v-form" disabled={busy}>
              {!clinic && saved.length > 0 && (
                <label>
                  Visit address
                  <select
                    required
                    value={f.patientAddressId}
                    onChange={(e) =>
                      change({ patientAddressId: e.target.value })
                    }
                  >
                    {saved.map((a) => (
                      <option value={a.id} key={a.id}>
                        {a.label} · {addressText(a)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <CoverageNotice
                outsideCoverage={outsideCoverage}
                locality={selectedAddress?.locality}
              />
              {!clinic && (
                <div className="vb-address-actions">
                  {selectedAddress &&
                    !lockedAddressIds.includes(selectedAddress.id) && (
                      <button
                        className="text-link add"
                        type="button"
                        onClick={() => {
                          setAddressForm(selectedAddress);
                          setError("");
                          setResults(null);
                        }}
                      >
                        <Pencil size={16} /> Edit address
                      </button>
                    )}
                  <button
                    className="text-link add"
                    type="button"
                    onClick={() => {
                      setAddressForm("add");
                      setError("");
                      setResults(null);
                    }}
                  >
                    <Plus size={16} />{" "}
                    {saved.length
                      ? "Add another address"
                      : "Add your home address"}
                  </button>
                </div>
              )}
              <label>
                Treatment
                <select
                  required
                  disabled={!list.length}
                  value={f.serviceId}
                  onChange={(e) => change({ serviceId: e.target.value })}
                >
                  {!list.length && (
                    <option value="">
                      No {clinic ? "clinic" : "home"} treatments listed yet
                    </option>
                  )}
                  {list.map((s) => (
                    <option value={s.id} key={s.id}>
                      {s.name.replace(/ \(Clinic\)$/, "")}
                    </option>
                  ))}
                </select>
              </label>
              <div className="vb-days" role="group" aria-label="Quick dates">
                {["Today", "Tomorrow", "In two days"].map((label, i) => {
                  const day = indiaDate(Date.now() + i * 86400000);
                  return (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={f.date === day}
                      onClick={() => change({ date: day })}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <div className="pair">
                <label>
                  Preferred date
                  <input
                    required
                    type="date"
                    min={indiaDate()}
                    value={f.date}
                    onChange={(e) => change({ date: e.target.value })}
                  />
                </label>
                <label>
                  Time (IST)
                  <input
                    type="time"
                    required
                    value={f.startTime}
                    onChange={(e) => change({ startTime: e.target.value })}
                  />
                </label>
              </div>
              <p className="pt-inline">
                <Clock3 /> {durationMinutes}-minute {clinic ? "clinic" : "home"}{" "}
                session
              </p>
              <button
                disabled={
                  !f.serviceId ||
                  (!clinic && !f.patientAddressId) ||
                  outsideCoverage ||
                  busy
                }
                className="primary"
              >
                <Search />
                {busy ? "Checking availability…" : "Find physiotherapists"}
              </button>
            </fieldset>
          </form>
          {results && (
            <section
              aria-live="polite"
              className="result"
              tabIndex={-1}
              ref={resultSection}
            >
              <h3>
                {results.providers.length
                  ? "Available physiotherapists"
                  : "No matching physiotherapists"}
              </h3>
              {!results.providers.length &&
                (alternatives.length ? (
                  <>
                    <p>Available times on this date (IST)</p>
                    <div className="vb-days">
                      {alternatives.map((time) => (
                        <button
                          type="button"
                          key={time}
                          onClick={() => {
                            change({ startTime: time });
                            void search(1, { ...f, startTime: time });
                          }}
                        >
                          {time}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <p>Try another date, time or treatment.</p>
                ))}
              {results.providers.map((p) => (
                <div className="v-row" key={p.id}>
                  <div>
                    <strong>{p.displayName}</strong>
                    {clinic && <p>{clinicText(p.clinic)}</p>}
                  </div>
                  <button
                    className="outline"
                    onClick={() => {
                      if (lastProvider.current !== p.id || !requestKey.current)
                        requestKey.current = crypto.randomUUID();
                      lastProvider.current = p.id;
                      setChosen(p);
                    }}
                  >
                    Select <ArrowRight />
                  </button>
                </div>
              ))}
              {results.totalPages > 1 && (
                <div className="v-actions">
                  <button
                    disabled={results.page === 1}
                    onClick={() => void search(results.page - 1)}
                  >
                    Previous
                  </button>
                  <span>
                    {results.page} of {results.totalPages}
                  </span>
                  <button
                    disabled={results.page === results.totalPages}
                    onClick={() => void search(results.page + 1)}
                  >
                    Next
                  </button>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </>
  );
}
