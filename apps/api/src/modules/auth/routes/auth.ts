import { addMissingDocuments } from "../../physiotherapist/documents.js";
import { sendCode } from "../services/verification.js";
import { signupOptions } from "../services/delivery.js";
import { emailAddress, mobile } from "../schemas/contact.js";
import { limitAttempts } from "../middleware/limits.js";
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

router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/signup-options", (_req, res) => {
  res.json(signupOptions());
});
for (const channel of ["email", "phone"] as const) {
  router.post("/" + channel + "-code", (req, res, next) => {
    const schema =
      channel === "phone"
        ? z.object({ phone: mobile })
        : z.object({ email: emailAddress });
    const body = schema.strict().parse(req.body);
    const target = "phone" in body ? body.phone : body.email;
    void sendCode(channel, target)
      .then(() =>
        res
          .status(202)
          .json({
            message:
              "Check your " +
              (channel === "phone" ? "SMS" : "email") +
              " for the signup code.",
          }),
      )
      .catch(next);
  });
}
router.post("/register", validate(registerSchema), registerController);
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
router.post("/refresh", validate(refreshSchema), refreshController);
router.post("/logout", validate(logoutSchema), logoutController);
router.post("/logout-all", authenticate, logoutAllController);
router.get("/me", authenticate, meController);

export default router;
