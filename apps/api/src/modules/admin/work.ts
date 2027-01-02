import { z } from "zod";
import { prisma } from "../../db.js";
import { ApiError } from "../../common/errors/api-error.js";
import { dueToday } from "../reception/work.js";
import { verified, active } from "../intro-call/routes.js";
import { homeVisitZone } from "../home-visit/services/coverage.js";
import { matchArea } from "../home-visit/services/eligibility.js";
import { openings } from "../availability/services/discovery.js";
import {
  workingDay,
  fitsWorkingHours,
} from "../availability/services/availability.js";
import { indiaDay, homeStart } from "../availability/services/india-time.js";
import type { Prisma } from "@prisma/client";

export async function work(query: unknown) {
  z.object({}).strict().parse(query);
  const waiting: Prisma.BookingWhereInput = {
    OR: [
      { status: "REQUESTED" },
      { status: "ACCEPTED", homeVisit: { status: "ASSIGNED" } },
    ],
  };
  const review = {
    verificationStatus: "PENDING" as const,
    user: {
      accountStatus: "PENDING_VERIFICATION" as const,
      role: "PHYSIOTHERAPIST" as const,
    },
  };
  const callbacks: Prisma.IntroCallWhereInput = {
    ...dueToday(),
    status: { in: ["REQUESTED", "CONFIRMED"] },
    physiotherapist: verified,
    patient: { ...active, user: { ...active.user, role: "PATIENT" } },
  };
  const [visits, awaiting, applications, pending, due, unassigned, completed] =
    await Promise.all([
      prisma.booking.findMany({
        where: waiting,
        select: {
          id: true,
          scheduledStart: true,
          physiotherapist: { select: { id: true, displayName: true } },
          service: { select: { name: true } },
        },
        orderBy: [{ scheduledStart: "asc" }, { id: "asc" }],
        take: 10,
      }),
      prisma.booking.count({ where: waiting }),
      prisma.physiotherapist.findMany({
        where: review,
        select: {
          id: true,
          displayName: true,
          createdAt: true,
          academicRecord: { select: { reviewedAt: true } },
          documents: { where: { kind: "REGISTRATION" }, select: { id: true } },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 10,
      }),
      prisma.physiotherapist.count({ where: review }),
      prisma.introCall.count({ where: callbacks }),
      prisma.introCall.count({
        where: {
          AND: [
            callbacks,
            { OR: [{ work: null }, { work: { is: { ownerId: null } } }] },
          ],
        },
      }),
      prisma.booking.count({
        where: {
          status: "COMPLETED",
          scheduledStart: {
            gte: homeStart(indiaDay(new Date()), "00:00"),
            lte: new Date(),
          },
        },
      }),
    ]);
  return {
    visits,
    awaiting,
    applications: applications.map(({ documents, academicRecord, ...p }) => ({
      ...p,
      registration: documents.length > 0,
      academicReviewed: !!academicRecord?.reviewedAt,
    })),
    pending,
    due,
    unassigned,
    completed,
  };
}
export async function diagnose(query: unknown) {
  const { provider, service, locality, start } = z
    .object({
      provider: z.string().cuid(),
      service: z.string().cuid(),
      locality: z.string().trim().min(1).max(80).optional(),
      start: z
        .string()
        .datetime()
        .transform((s) => new Date(s)),
    })
    .strict()
    .parse(query);
  const [p, s] = await Promise.all([
    prisma.physiotherapist.findUnique({
      where: { id: provider },
      select: {
        isActive: true,
        verificationStatus: true,
        user: { select: { accountStatus: true, role: true } },
        services: {
          where: { serviceId: service, isActive: true },
          select: { id: true },
        },
        serviceAreas: { where: { isActive: true } },
        clinic: { select: { isActive: true, address: true } },
      },
    }),
    prisma.service.findUnique({
      where: { id: service },
      select: { isActive: true, visitType: true },
    }),
  ]);
  if (!s || !p)
    throw ApiError.notFound(
      "NOT_FOUND",
      "Select an existing treatment and physiotherapist.",
    );
  const reasons: string[] = [];
  if (
    !p.isActive ||
    p.verificationStatus !== "VERIFIED" ||
    p.user.accountStatus !== "ACTIVE" ||
    p.user.role !== "PHYSIOTHERAPIST"
  )
    reasons.push("The physiotherapist is not active and approved.");
  if (!s.isActive) reasons.push("This treatment is inactive.");
  if (!p.services.length)
    reasons.push(
      "This treatment is not selected under Availability → Treatments.",
    );
  const home = s.visitType === "HOME_VISIT";
  let addressCheck = false;
  if (home) {
    const address = {
      locality: locality ?? null,
      city: "Varanasi",
      state: "Uttar Pradesh",
      postalCode: "",
      latitude: null,
      longitude: null,
    };
    const zone = homeVisitZone(address);
    if (!zone)
      reasons.push("This locality is outside the current service area.");
    else if (!matchArea(address, p.serviceAreas).match) {
      addressCheck = p.serviceAreas.some(
        (a) =>
          (!a.name.startsWith("Varanasi: ") ||
            a.name === "Varanasi: " + zone) &&
          a.city.toLowerCase() === "varanasi" &&
          !!a.postalCode,
      );
      if (!addressCheck)
        reasons.push(
          "The physiotherapist has not enabled this locality under Service areas.",
        );
    }
  } else if (!p.clinic?.isActive || !p.clinic.address)
    reasons.push("An active clinic with an address is required.");
  const minutes = home ? 45 : 30;
  if (
    +start <= Date.now() ||
    start.getUTCSeconds() ||
    start.getUTCMilliseconds() ||
    indiaDay(start) !== indiaDay(new Date(+start + minutes * 60000))
  )
    reasons.push("Choose a future visit that ends before midnight IST.");
  const day = indiaDay(start);
  const [hours, free] = await Promise.all([
    workingDay(day, provider),
    openings(provider, start, minutes),
  ]);
  const minute = (+start - +homeStart(day, "00:00")) / 60000;
  if (!fitsWorkingHours(minute, minute + minutes, hours.slots, []))
    reasons.push("The full visit is outside working hours.");
  else if (
    !fitsWorkingHours(minute, minute + minutes, hours.slots, hours.exceptions)
  )
    reasons.push("The physiotherapist has blocked this time.");
  else if (!free.available && +start > Date.now())
    reasons.push("A visit or confirmed call overlaps this slot.");
  return {
    reasons,
    addressCheck,
    availableTimes: free.availableTimes,
    minutes,
  };
}
