import {
  Router,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { broadcastConfig, grant } from "./realtime.js";
import { prisma } from "../../db.js";
import { authenticate } from "../auth/middleware/auth.js";
import { authorize } from "../auth/middleware/rbac.js";
import { ApiError } from "../../common/errors/api-error.js";

const router = Router();
router.use(
  authenticate,
  authorize("PATIENT", "PHYSIOTHERAPIST"),
  (_, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  },
);
const fix = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy: z.number().min(0).max(1000),
    capturedAt: z.number().int().positive(),
  })
  .strict();
type Point = z.infer<typeof fix> & { receivedAt: number };
// Single instance: only the latest point is held. No location trail or database records.
const points = new Map<string, Point>();
const ttl = 45_000;
export const clearPoint = (id: string) => {
  points.delete(id);
};
const cleanup = setInterval(() => {
  for (const [id, point] of points)
    if (Date.now() - point.receivedAt >= ttl) clearPoint(id);
}, 5_000);
cleanup.unref();
function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res).catch(next);
  };
}
async function trip(req: Request, db: Prisma.TransactionClient = prisma) {
  const id = z.string().cuid().parse(req.params.id);
  const patient = req.user!.role === "PATIENT";
  const user = {
    id: req.user!.sub,
    accountStatus: "ACTIVE" as const,
    role: patient ? ("PATIENT" as const) : ("PHYSIOTHERAPIST" as const),
  };
  const visit = await db.homeVisit.findFirst({
    where: {
      bookingId: id,
      booking: {
        visitType: "HOME_VISIT",
        ...(patient
          ? { patient: { isActive: true, user } }
          : {
              physiotherapist: {
                isActive: true,
                verificationStatus: "VERIFIED",
                user,
              },
            }),
      },
    },
    select: {
      status: true,
      onTheWayAt: true,
      booking: {
        select: {
          status: true,
          patientAddress: { select: { latitude: true, longitude: true } },
        },
      },
    },
  });
  if (!visit)
    throw ApiError.notFound("VISIT_NOT_FOUND", "Home visit not found.");
  const active =
    visit.status === "ON_THE_WAY" &&
    visit.booking.status === "CONFIRMED" &&
    visit.onTheWayAt !== null &&
    visit.onTheWayAt.getTime() <= Date.now() &&
    Date.now() - visit.onTheWayAt.getTime() < 2 * 3600_000;
  if (!active) clearPoint(id);
  return { visit, id, active };
}
router.get(
  "/:id",
  handle(async (req, res) => {
    const { visit, id, active } = await trip(req);
    const config = active ? broadcastConfig() : null;
    const realtime = config
      ? grant(
          config,
          id,
          req.user!.sub,
          req.user!.role === "PHYSIOTHERAPIST",
          visit.onTheWayAt!,
        )
      : undefined;
    const latest = config ? undefined : points.get(id);
    const point =
      active && latest && Date.now() - latest.receivedAt < ttl ? latest : null;
    const address = visit.booking.patientAddress;
    const target =
      active && address?.latitude != null && address.longitude != null
        ? address
        : null;
    res.json({ active, status: visit.status, point, target, realtime });
  }),
);
function freshFix(req: Request) {
  const data = fix.parse(req.body);
  const now = Date.now();
  if (data.capturedAt < now - 30_000 || data.capturedAt > now + 10_000)
    throw ApiError.badRequest(
      "STALE_POSITION",
      "Waiting for a fresh location fix.",
    );
  return data;
}
router.post(
  "/:id/checkpoint",
  authorize("PHYSIOTHERAPIST"),
  handle(async (req, res) => {
    if (!broadcastConfig())
      throw ApiError.conflict("NOT_ENABLED", "Checkpoints are not enabled.");
    const { id, active } = await trip(req);
    if (!active)
      throw ApiError.conflict(
        "TRACKING_CLOSED",
        "Location sharing is only available during travel.",
      );
    const data = freshFix(req);
    const stored = await prisma.$transaction(async (tx) => {
      // Serialize all writers for the same visit, including different API replicas.
      await tx.$queryRaw`SELECT "bookingId" FROM "home_visits" WHERE "bookingId" = ${id} FOR UPDATE`;
      const current = await trip(req, tx);
      if (!current.active)
        throw ApiError.conflict("TRACKING_CLOSED", "This trip has ended.");
      const latest = await tx.tripCheckpoint.findFirst({
        where: { bookingId: id },
        orderBy: { recordedAt: "desc" },
      });
      const now = Date.now();
      if (
        latest &&
        (now - latest.recordedAt.getTime() < 20_000 ||
          latest.capturedAt.getTime() >= data.capturedAt)
      )
        return false;
      await tx.tripCheckpoint.create({
        data: {
          ...data,
          bookingId: id,
          capturedAt: new Date(data.capturedAt),
          recordedAt: new Date(now),
        },
      });
      return true;
    });
    res.status(stored ? 201 : 204).end();
  }),
);
router.post(
  "/:id",
  authorize("PHYSIOTHERAPIST"),
  handle(async (req, res) => {
    const { id, active } = await trip(req);
    if (!active)
      throw ApiError.conflict(
        "TRACKING_CLOSED",
        "Location sharing is only available during travel.",
      );
    if (broadcastConfig())
      throw ApiError.conflict("USE_BROADCAST", "Use the private trip channel.");
    const data = freshFix(req);
    const now = Date.now();
    const previous = points.get(id);
    if (previous && data.capturedAt <= previous.capturedAt)
      throw ApiError.conflict(
        "STALE_POSITION",
        "A newer location is already available.",
      );
    if (previous && now - previous.receivedAt < 1000)
      throw new ApiError(429, "LIMIT", "Wait before sending another location.");
    points.set(id, { ...data, receivedAt: now });
    res.status(204).end();
  }),
);
router.delete(
  "/:id",
  authorize("PHYSIOTHERAPIST"),
  handle(async (req, res) => {
    const { id } = await trip(req);
    clearPoint(id);
    res.status(204).end();
  }),
);
export default router;
