import { addMissingDocuments } from "../../physiotherapist/documents.js";
import { emailEnabled, sendCode } from "../services/email.js";
import { z } from "zod";
import { Router } from "express";
import {
  registerController,
  loginController,
  refreshController,
  logoutController,
  logoutAllController,
  meController,
} from "../controllers/auth.js";
import { validate } from "../../../common/middleware/validate.js";
import { authenticate } from "../middleware/auth.js";
import {
  registerSchema,
  loginSchema,
  refreshSchema,
  logoutSchema,
} from "../schemas/auth.js";

const router = Router();

router.get("/signup-options", (_req, res) => {
  res
    .set("Cache-Control", "no-store")
    .json({ emailVerification: emailEnabled() });
});
router.post("/email-code", (req, res, next) => {
  const { email } = z
    .object({ email: registerSchema.shape.body.shape.email })
    .strict()
    .parse(req.body);
  void sendCode(email)
    .then(() =>
      res
        .status(202)
        .json({ message: "Check your email for the signup code." }),
    )
    .catch(next);
});
router.post("/register", validate(registerSchema), registerController);
router.post("/pending-documents", (req, res, next) => {
  void addMissingDocuments(req.body)
    .then(() =>
      res.status(201).json({ message: "Documents submitted for review." }),
    )
    .catch(next);
});
router.post("/staff/login", validate(loginSchema), loginController);
router.post("/staff/refresh", validate(refreshSchema), refreshController);
router.post("/login", validate(loginSchema), loginController);
router.post("/refresh", validate(refreshSchema), refreshController);
router.post("/logout", validate(logoutSchema), logoutController);
router.post("/logout-all", authenticate, logoutAllController);
router.get("/me", authenticate, meController);

export default router;
