import { Router } from "express";
import { z } from "zod";
import { adminHolidays } from "../availability/services/holidays.js";
import { replace, replacements } from "./replacement.js";

const router = Router();
const id = z.string().cuid();
router.get("/holidays", async (_req, res, next) => {
  try {
    res.json({ holidays: await adminHolidays() });
  } catch (e) {
    next(e);
  }
});
router.get("/holidays/:holidayId/visits/:id", async (req, res, next) => {
  try {
    const providers = await replacements(
      id.parse(req.params.id),
      id.parse(req.params.holidayId),
    );
    res.json({ providers });
  } catch (e) {
    next(e);
  }
});
router.post("/holidays/:holidayId/visits/:id", async (req, res, next) => {
  try {
    const { providerId } = z
      .object({ providerId: id })
      .strict()
      .parse(req.body);
    res.json(
      await replace(
        id.parse(req.params.id),
        id.parse(req.params.holidayId),
        providerId,
        req.user!.sub,
      ),
    );
  } catch (e) {
    next(e);
  }
});
export default router;
