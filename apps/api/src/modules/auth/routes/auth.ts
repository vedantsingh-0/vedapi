import { addMissingDocuments } from "../../physiotherapist/documents.js";
import { checkPhoneEligibility } from "../services/firebase.js";
import { resetPassword } from "../services/recovery.js";
import { resetSchema } from "../schemas/auth.js";
import { sendCode } from "../services/verification.js";
import { signupOptions } from "../services/delivery.js";
import { emailAddress, mobile } from "../schemas/contact.js";
import { limitAttempts, limitSignup } from "../middleware/limits.js";
import { z } from "zod";
import { Router } from "express";
import {
  registerController,
  loginController,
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
  phoneLoginSchema,
  emailLoginSchema,
  refreshSchema,
  logoutSchema,
} from "../schemas/auth.js";

const router = Router();

router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/signup-options", (_req, res) => {
  res.json(signupOptions());
});
router.post("/login/email-code", limitSignup, (req, res, next) => {
  const { email } = z.object({ email: emailAddress }).strict().parse(req.body);
  // Never reveal that an address is registered before the code is verified.
  void sendCode(email, "login")
    .then(() =>
      res.status(202).json({ message: "Check your email for a sign-in code." }),
    )
    .catch(next);
});
router.post("/recovery/email-code", limitSignup, (req, res, next) => {
  const { email } = z.object({ email: emailAddress }).strict().parse(req.body);
  // Same delivery and response for every valid address. No account lookup here.
  void sendCode(email, "recovery")
    .then(() =>
      res.status(202).json({ message: "Check your email for a reset code." }),
    )
    .catch(next);
});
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
router.post("/email-code", limitSignup, (req, res, next) => {
  const { email } = z.object({ email: emailAddress }).strict().parse(req.body);
  void sendCode(email)
    .then(() =>
      res
        .status(202)
        .json({ message: "Check your email for the signup code." }),
    )
    .catch(next);
});
// This preflight does not send messages. The same check runs again at registration.
router.post(["/phone-check", "/phone-test"], limitSignup, (req, res) => {
  const { phone } = z.object({ phone: mobile }).strict().parse(req.body);
  checkPhoneEligibility(phone);
  res.json({ eligible: true });
});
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
  "/staff/login",
  validate(loginSchema),
  limitAttempts,
  loginController,
);
router.post("/staff/refresh", validate(refreshSchema), refreshController);
router.post("/login", validate(loginSchema), limitAttempts, loginController);
router.post(
  "/phone-login",
  validate(phoneLoginSchema),
  limitAttempts,
  otpLoginController,
);
router.post(
  "/email-login",
  validate(emailLoginSchema),
  limitAttempts,
  otpLoginController,
);
router.post("/refresh", validate(refreshSchema), refreshController);
router.post("/logout", validate(logoutSchema), logoutController);
router.post("/logout-all", authenticate, logoutAllController);
router.get("/me", authenticate, meController);

export default router;
