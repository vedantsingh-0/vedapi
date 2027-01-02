import { work, diagnose } from "./work.js";
import * as schedule from "./schedule.js";
import holidays from "./holidays.js";
import { Router } from "express";
import { prisma } from "../../db.js";
import { authenticate } from "../auth/middleware/auth.js";
import { authorize } from "../auth/middleware/rbac.js";

const router = Router();

router.use(authenticate, authorize("PLATFORM_ADMIN"), (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
router.use(holidays);
for (const [path, read] of Object.entries({ ...schedule, work, diagnose })) {
  router.get("/" + path, async (req, res, next) => {
    try {
      res.json(await read(req.query));
    } catch (error) {
      next(error);
    }
  });
}

router.get("/overview", async (_req, res, next) => {
  try {
    const [patients, bookings, calls, services, clinicians] = await Promise.all(
      [
        prisma.patient.count(),
        prisma.booking.count(),
        prisma.introCall.count(),
        prisma.service.count({ where: { isActive: true } }),
        prisma.physiotherapist.groupBy({
          by: ["verificationStatus"],
          _count: { _all: true },
        }),
      ],
    );
    const total = (status: string) =>
      clinicians.find((row) => row.verificationStatus === status)?._count
        ._all ?? 0;
    res.json({
      patients,
      bookings,
      calls,
      services,
      pending: total("PENDING"),
      verified: total("VERIFIED"),
      rejected: total("REJECTED"),
    });
  } catch (error) {
    next(error);
  }
});

export default router;
