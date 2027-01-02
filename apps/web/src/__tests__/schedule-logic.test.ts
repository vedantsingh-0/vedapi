import { describe, expect, it } from "vitest";
import {
  availableHomeVisitActions,
  dayKeyFromDate,
  describeDay,
  filterByLocalDay,
  formatLocalTime,
  localDayKey,
  sortByInstant,
  startOfLocalDay,
} from "../schedule/logic";

/**
 * Pure schedule-logic tests (TZ-agnostic: all assertions are relative to the
 * same fixed instant, never to a hardcoded UTC/local expectation).
 */
describe("local-day grouping", () => {
  it("the same instant maps to the same local day key", () => {
    const d = new Date(2026, 5, 15, 23, 30, 0); // local parts, any TZ
    expect(localDayKey(d.toISOString())).toBe(dayKeyFromDate(d));
  });

  it("instants 48h apart map to different local days", () => {
    const a = new Date(2026, 5, 15, 12, 0, 0);
    const b = new Date(a.getTime() + 48 * 3600 * 1000);
    expect(localDayKey(a.toISOString())).not.toBe(localDayKey(b.toISOString()));
  });

  it("invalid input yields an empty key (never silently 'today')", () => {
    expect(localDayKey("not-a-date")).toBe("");
    expect(localDayKey("")).toBe("");
  });

  it("filterByLocalDay keeps only items whose instant is on that local day", () => {
    const today = startOfLocalDay(0);
    const onDay = new Date(today.getTime() + 3600 * 1000).toISOString();
    const nextDay = new Date(today.getTime() + 26 * 3600 * 1000).toISOString();
    const items = [{ t: onDay }, { t: nextDay }];
    const kept = filterByLocalDay(items, today, (i) => i.t);
    expect(kept).toEqual([{ t: onDay }]);
  });

  it("sortByInstant orders chronologically without mutating", () => {
    const late = new Date(2026, 5, 15, 12, 0, 0).toISOString();
    const early = new Date(2026, 5, 15, 9, 0, 0).toISOString();
    const items = [{ t: late }, { t: early }];
    const sorted = sortByInstant(items, (i) => i.t);
    expect(sorted.map((i) => i.t)).toEqual([early, late]);
    expect(items[0].t).toBe(late); // input untouched
  });

  it("formatLocalTime shows a clock time, empty string for invalid input", () => {
    expect(formatLocalTime(new Date(2026, 5, 15, 14, 5, 0).toISOString())).toMatch(/^\d{1,2}:\d{2}/);
    expect(formatLocalTime("junk")).toBe("");
  });

  it("describeDay labels today/tomorrow/yesterday/other", () => {
    expect(describeDay(startOfLocalDay(0), 0)).toMatch(/^Today -/);
    expect(describeDay(startOfLocalDay(1), 1)).toMatch(/^Tomorrow -/);
    expect(describeDay(startOfLocalDay(-1), -1)).toMatch(/^Yesterday -/);
    expect(describeDay(startOfLocalDay(3), 3)).not.toMatch(/^(Today|Tomorrow|Yesterday) -/);
  });
});

describe("lifecycle action mapping (mirrors backend VALID_TRANSITIONS)", () => {
  it("ASSIGNED -> [accept]", () => {
    expect(availableHomeVisitActions("ASSIGNED").map((a) => a.slug)).toEqual(["accept"]);
  });
  it("ACCEPTED -> [start, optional on-the-way]", () => {
    expect(availableHomeVisitActions("ACCEPTED").map((a) => a.slug)).toEqual(["start", "on-the-way"]);
  });
  it("ON_THE_WAY -> [start]", () => {
    expect(availableHomeVisitActions("ON_THE_WAY").map((a) => a.slug)).toEqual(["start"]);
  });
  it("offers a missed visit only after the start time and before the session", () => {
    for (const status of ["ACCEPTED", "ON_THE_WAY", "ARRIVED"]) {
      expect(availableHomeVisitActions(status).map((a) => a.slug)).not.toContain("no-show");
      expect(availableHomeVisitActions(status, true).map((a) => a.slug)).toContain("no-show");
    }
    for (const status of ["ASSIGNED", "IN_SESSION", "CANCELLED", "COMPLETED", "NO_SHOW"]) {
      expect(availableHomeVisitActions(status, true).map((a) => a.slug)).not.toContain("no-show");
    }
  });
  it("IN_SESSION -> [complete]", () => {
    expect(availableHomeVisitActions("IN_SESSION").map((a) => a.slug)).toEqual(["complete"]);
  });
  it("terminal/requested/unknown -> no actions", () => {
    for (const s of ["REQUESTED", "COMPLETED", "CANCELLED", "NO_SHOW", "BOGUS"]) {
      expect(availableHomeVisitActions(s)).toEqual([]);
    }
  });
});
