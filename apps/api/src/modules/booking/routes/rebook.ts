import { Router } from "express";
import { z } from "zod";
import { authorize } from "../../auth/middleware/rbac.js";
import {
  previewRebook,
  rebookSchema,
  submitRebook,
} from "../services/rebook.js";

const router = Router();
router.post(
  "/:id/rebook/availability",
  authorize("PATIENT"),
  async (req, res, next) => {
    try {
      const { params, body } = rebookSchema.parse(req);
      const availability = await previewRebook(
        req.user!.sub,
        params.id,
        body.slots,
      );
      res.set("Cache-Control", "private, no-store").json({ availability });
    } catch (e) {
      next(e);
    }
  },
);
router.post("/:id/rebook", authorize("PATIENT"), async (req, res, next) => {
  try {
    const { params, body } = rebookSchema.parse(req);
    const key = z.uuid().parse(req.get("Idempotency-Key"));
    const result = await submitRebook(
      req.user!.sub,
      params.id,
      body.slots,
      key,
    );
    res.status(201).json(result);
  } catch (e) {
    next(e);
  }
});
export default router;
