import { addMissingDocuments } from "../../physiotherapist/documents.js";
import { requestStaffCode } from "../services/auth.js";
import { resetPassword } from "../services/recovery.js";
import { resetSchema } from "../schemas/auth.js";
import { sendCode } from "../services/verification.js";
import { signupOptions } from "../services/delivery.js";
import { emailAddress } from "../schemas/contact.js";
import { limitAttempts, limitSignup } from "../middleware/limits.js";
import { z } from "zod";
import { Router } from "express";
import {
  registerController,
  staffLoginController,
  otpLoginController,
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
  staffLoginSchema,
  staffCodeSchema,
  emailLoginSchema,
  refreshSchema,
  logoutSchema,
} from "../schemas/auth.js";

const router = Router();

router.use((req, res, next) => {
  const site = req.get("Sec-Fetch-Site");
  const origin = req.get("Origin");
  const trusted = process.env.WEB_URL || "http://localhost:5173";
  if (
    req.method === "POST" &&
    ((site && site !== "same-origin") ||
      (origin && origin !== trusted.replace(/\/$/, "")) ||
      !req.is("application/json"))
  ) {
    res
      .status(403)
      .json({
        error: { code: "ORIGIN_DENIED", message: "Use the Vedapi website." },
      });
    return;
  }
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/signup-options", (_req, res) => {
  res.json(signupOptions());
});
// A code request never reveals whether the address already has an account.
const requestCode = z.object({ email: emailAddress }).strict();
for (const [path, purpose] of [
  ["/email-code", "signup"],
  ["/login/email-code", "login"],
  ["/recovery/email-code", "recovery"],
  ["/pending-documents/email-code", "documents"],
] as const) {
  router.post(path, limitSignup, (req, res, next) => {
    const { email } = requestCode.parse(req.body);
    void sendCode(email, purpose)
      .then(() =>
        res.status(202).json({ message: "Check your email for the code." }),
      )
      .catch(next);
  });
}
router.post(
  "/recovery/reset",
  validate(resetSchema),
  limitSignup,
  (req, res, next) => {
    void resetPassword(resetSchema.shape.body.parse(req.body))
      .then(() => res.json({ message: "Password updated. Sign in again." }))
      .catch(next);
  },
);
router.post(
  "/register",
  validate(registerSchema),
  limitSignup,
  registerController,
);
router.post("/pending-documents", limitAttempts, (req, res, next) => {
  void addMissingDocuments(req.body)
    .then(() =>
      res.status(201).json({ message: "Documents submitted for review." }),
    )
    .catch(next);
});
router.post(
  "/staff/email-code",
  validate(staffCodeSchema),
  limitAttempts,
  async (req, res, next) => {
    try {
      await requestStaffCode(staffCodeSchema.shape.body.parse(req.body));
      res.status(202).json({ message: "Check your staff email for the code." });
    } catch (error) {
      next(error);
    }
  },
);
router.post(
  "/staff/login",
  validate(staffLoginSchema),
  limitAttempts,
  staffLoginController,
);
router.post(
  "/session/:sessionId/staff/refresh",
  validate(refreshSchema),
  refreshController,
);
router.post("/login", validate(loginSchema), limitAttempts, otpLoginController);
router.post(
  "/email-login",
  validate(emailLoginSchema),
  limitAttempts,
  otpLoginController,
);
router.post(
  "/session/:sessionId/refresh",
  validate(refreshSchema),
  refreshController,
);
router.post(
  "/session/:sessionId/logout",
  validate(logoutSchema),
  logoutController,
);
router.post("/logout-all", authenticate, logoutAllController);
router.get("/me", authenticate, meController);

export default router;
