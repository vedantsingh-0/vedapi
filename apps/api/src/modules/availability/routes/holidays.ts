import { Router } from "express";
import { z } from "zod";
import { authorize } from "../../auth/middleware/rbac.js";
import { myHolidays, removeHoliday, setHoliday } from "../services/holidays.js";

const router = Router();
router.use("/holidays", authorize("PHYSIOTHERAPIST"), (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
router.get("/holidays", async (req, res, next) => {
  try {
    res.json({ holidays: await myHolidays(req.user!.sub) });
  } catch (e) {
    next(e);
  }
});
router.post("/holidays", async (req, res, next) => {
  try {
    const { date } = z.object({ date: z.iso.date() }).strict().parse(req.body);
    res.status(201).json(await setHoliday(req.user!.sub, date));
  } catch (e) {
    next(e);
  }
});
router.delete("/holidays/:id", async (req, res, next) => {
  try {
    await removeHoliday(req.user!.sub, z.string().cuid().parse(req.params.id));
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});
export default router;
