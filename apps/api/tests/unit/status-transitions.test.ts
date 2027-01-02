import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/common/errors/api-error.js";
import {
  getAllowedHomeVisitTransitions,
  isTerminalHomeVisitStatus,
  isValidHomeVisitTransition,
  validateHomeVisitTransition,
  type HomeVisitStatus,
} from "../../src/modules/home-visit/services/status-transitions.js";

/**
 * Stage 0 Task-8 regression preservation (unit level, no database):
 * the home-visit lifecycle transition map must keep behaving exactly as
 * it did when Task 8 was runtime-verified (T4 of the Task-8 test run).
 */

const FULL_HAPPY_PATH: Array<[HomeVisitStatus, HomeVisitStatus]> = [
  ["REQUESTED", "ASSIGNED"],
  ["ASSIGNED", "ACCEPTED"],
  ["ACCEPTED", "IN_SESSION"],
  ["ON_THE_WAY", "IN_SESSION"],
  ["ACCEPTED", "ON_THE_WAY"],
  ["ON_THE_WAY", "ARRIVED"],
  ["ARRIVED", "IN_SESSION"],
  ["IN_SESSION", "COMPLETED"],
];

describe("HomeVisit status transitions (Task 8 regression)", () => {
  it.each(FULL_HAPPY_PATH)("allows %s -> %s", (from, to) => {
    expect(isValidHomeVisitTransition(from, to)).toBe(true);
    expect(() => validateHomeVisitTransition(from, to)).not.toThrow();
  });

  it("does not skip acceptance, session start, or completion", () => {
    for (const status of ["REQUESTED", "ASSIGNED", "CANCELLED", "COMPLETED", "NO_SHOW", "IN_SESSION"] as const) {
      expect(isValidHomeVisitTransition(status, "IN_SESSION")).toBe(false);
    }
    expect(isValidHomeVisitTransition("ACCEPTED", "COMPLETED")).toBe(false);
    expect(isValidHomeVisitTransition("ON_THE_WAY", "COMPLETED")).toBe(false);
    expect(isValidHomeVisitTransition("IN_SESSION", "ON_THE_WAY")).toBe(false);
  });

  it("allows cancellation from every cancellable state", () => {
    const cancellable: HomeVisitStatus[] = [
      "REQUESTED",
      "ASSIGNED",
      "ACCEPTED",
      "ON_THE_WAY",
      "ARRIVED",
      "IN_SESSION",
    ];
    for (const s of cancellable) {
      expect(isValidHomeVisitTransition(s, "CANCELLED")).toBe(true);
    }
  });

  it("allows no-show only after acceptance and before the session", () => {
    for (const s of ["ACCEPTED", "ON_THE_WAY", "ARRIVED"] as const) {
      expect(isValidHomeVisitTransition(s, "NO_SHOW")).toBe(true);
    }
    for (const s of ["REQUESTED", "ASSIGNED", "IN_SESSION"] as const) {
      expect(isValidHomeVisitTransition(s, "NO_SHOW")).toBe(false);
    }
  });

  it("rejects invalid transitions with INVALID_HOME_VISIT_TRANSITION (400)", () => {
    expect(() => validateHomeVisitTransition("COMPLETED", "ASSIGNED")).toThrowError(ApiError);
    try {
      validateHomeVisitTransition("IN_SESSION", "ASSIGNED");
      expect.unreachable("should have thrown");
    } catch (e) {
      const api = e as ApiError;
      expect(api.statusCode).toBe(400);
      expect(api.code).toBe("INVALID_HOME_VISIT_TRANSITION");
    }
  });

  it("treats COMPLETED, CANCELLED and NO_SHOW as terminal", () => {
    for (const s of ["COMPLETED", "CANCELLED", "NO_SHOW"] as const) {
      expect(isTerminalHomeVisitStatus(s)).toBe(true);
      expect(getAllowedHomeVisitTransitions(s)).toHaveLength(0);
    }
  });

  it("rejects any transition out of a terminal state", () => {
    for (const terminal of ["COMPLETED", "CANCELLED", "NO_SHOW"] as const) {
      for (const target of [
        "REQUESTED",
        "ASSIGNED",
        "ACCEPTED",
        "ON_THE_WAY",
        "ARRIVED",
        "IN_SESSION",
        "COMPLETED",
        "CANCELLED",
        "NO_SHOW",
      ] as const) {
        expect(isValidHomeVisitTransition(terminal, target)).toBe(false);
      }
    }
  });
});
