import { useState } from "react";
import { ArrowRight, ChevronDown, MapPin, Stethoscope } from "lucide-react";
import { callTime } from "@/intro/api";
import { clinicText, type Provider, type ProviderResults } from "./api";
import "./providers.css";

export function ProviderProfile({ provider }: { provider: Provider }) {
  const details = [
    provider.qualification,
    provider.specialization,
    provider.yearsOfExperience
      ? provider.yearsOfExperience +
        (provider.yearsOfExperience === 1 ? " year" : " years") +
        " of experience"
      : null,
  ].filter(Boolean);
  return (
    <div className="vp-profile">
      <span className="vp-mark" aria-hidden="true">
        <Stethoscope />
      </span>
      <div>
        <strong>{provider.displayName}</strong>
        {details.length > 0 && <p>{details.join(" · ")}</p>}
        {provider.clinic && (
          <p>
            <MapPin />
            {clinicText(provider.clinic)}
          </p>
        )}
      </div>
    </div>
  );
}

function Choice({
  provider,
  time,
  other,
  onSelect,
}: {
  provider: Provider;
  time: string;
  other: boolean;
  onSelect: (provider: Provider, time: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const times = (provider.availableTimes ?? []).filter((t) => t !== time);
  const closest = times
    .slice()
    .sort((a, b) => {
      const minute = (t: string) =>
        Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
      return (
        Math.abs(minute(a) - minute(time)) - Math.abs(minute(b) - minute(time))
      );
    })
    .slice(0, 4)
    .sort();
  return (
    <article className="vp-card">
      <ProviderProfile provider={provider} />
      <details open={other} className="vp-detail">
        <summary>
          View profile <ChevronDown />
        </summary>
        {provider.bio && <p>{provider.bio}</p>}
        {!provider.bio &&
          !provider.qualification &&
          !provider.specialization &&
          !provider.yearsOfExperience && (
            <p>No additional profile details listed.</p>
          )}
        {times.length > 0 && (
          <div className="vp-times">
            <p>Other available times (IST)</p>
            <div className="vp-slots">
              {(expanded ? times : closest).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-label={`Choose ${provider.displayName} at ${callTime(t)}`}
                  onClick={() => onSelect(provider, t)}
                >
                  {callTime(t)}
                </button>
              ))}
              {times.length > 4 && (
                <button type="button" onClick={() => setExpanded(!expanded)}>
                  {expanded ? "Fewer times" : "All times"}
                </button>
              )}
            </div>
          </div>
        )}
      </details>
      {!other && (
        <button
          type="button"
          className="vp-select"
          aria-label={`Choose ${provider.displayName} at ${callTime(time)}`}
          onClick={() => onSelect(provider, time)}
        >
          Choose at {callTime(time)} <ArrowRight />
        </button>
      )}
    </article>
  );
}

export function ProviderChoices({
  results,
  time,
  onSelect,
}: {
  results: ProviderResults;
  time: string;
  onSelect: (provider: Provider, time: string) => void;
}) {
  const others = results.alternatives ?? [];
  return (
    <div className="vp-results">
      <h3>
        {results.providers.length
          ? "Available at " + callTime(time) + " IST"
          : "No physiotherapists available at " + callTime(time) + " IST"}
      </h3>
      {results.providers.map((p) => (
        <Choice
          key={p.id}
          provider={p}
          time={time}
          other={false}
          onSelect={onSelect}
        />
      ))}
      {others.length > 0 && <h3>Available at other times on this date</h3>}
      {others.map((p) => (
        <Choice key={p.id} provider={p} time={time} other onSelect={onSelect} />
      ))}
      {!results.providers.length && !others.length && (
        <p>Try a different date or treatment.</p>
      )}
    </div>
  );
}
