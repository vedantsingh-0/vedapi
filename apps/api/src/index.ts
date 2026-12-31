import { signupOptions } from "./modules/auth/services/delivery.js";
import "dotenv/config";
import express from "express";
import { stagingAccess, stagingWeb } from "./staging.js";
import { prisma } from "./db.js";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import adminRoutes from "./modules/admin/routes.js";
import authRoutes from "./modules/auth/routes/auth.js";
import patientRoutes from "./modules/patient/routes/patient.js";
import physiotherapistRoutes from "./modules/physiotherapist/routes/physiotherapist.js";
import specialtyRoutes from "./modules/specialty/routes/specialty.js";
import serviceRoutes from "./modules/service/routes/service.js";
import serviceAreaRoutes from "./modules/service-area/routes/service-area.js";
import availabilityRoutes from "./modules/availability/routes/availability.js";
import trackingRoutes from "./modules/tracking/routes.js";
import clinicProviderRoutes from "./modules/booking/routes/clinic-providers.js";
import bookingRoutes from "./modules/booking/routes/booking.js";
import receptionRoutes from "./modules/reception/routes.js";
import introCallRoutes from "./modules/intro-call/routes.js";
import homeVisitRoutes from "./modules/home-visit/routes/home-visit.js";
import { errorHandler } from "./common/middleware/error-handler.js";
import { correlationId } from "./common/middleware/correlation-id.js";

const app = express();
const staging = process.env.VEDAPI_STAGING === "true";
const channels = signupOptions();
if (
  (!channels.emailVerification || !channels.phoneVerification) &&
  process.env.NODE_ENV === "production" &&
  !staging
)
  throw new Error(
    "Both signup verification channels must be configured outside staging.",
  );
const emulator = channels.firebase?.mode === "emulator";
const hostedPhoneAuth =
  channels.firebase?.mode === "test" || channels.firebase?.mode === "pilot";
const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        ...(hostedPhoneAuth
          ? {
              scriptSrc: [
                "'self'",
                "https://www.google.com/recaptcha/",
                "https://www.gstatic.com/recaptcha/",
              ],
              frameSrc: [
                "https://www.google.com/recaptcha/",
                "https://recaptcha.google.com/recaptcha/",
                "https://" + channels.firebase?.authDomain,
              ],
            }
          : {}),
        connectSrc: [
          ...(hostedPhoneAuth
            ? [
                "https://identitytoolkit.googleapis.com",
                "https://securetoken.googleapis.com",
                "https://www.google.com/recaptcha/",
              ]
            : []),
          "'self'",
          "https://api.bigdatacloud.net/data/reverse-geocode-client",
        ],
      },
    },
  }),
);
app.use(
  cors({
    origin: process.env.WEB_URL || "http://localhost:5173",
    credentials: true,
  }),
);
if (!staging && process.env.NODE_ENV !== "production") app.use(morgan("dev"));
app.use(correlationId);

app.get("/api/health", async (_req, res) => {
  if (staging) {
    try {
      await prisma.user.count({ take: 1 });
    } catch {
      res.status(503).json({ status: "unavailable" });
      return;
    }
  }
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

if (staging) app.use(stagingAccess(process.env.VEDAPI_STAGING_PASSWORD ?? ""));
app.use(
  ["/api/auth/register", "/api/auth/pending-documents"],
  express.json({ limit: "6mb", inflate: false }),
);
app.use(express.json());

app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/patients", patientRoutes);
app.use("/api/physiotherapists", physiotherapistRoutes);
app.use("/api/specialties", specialtyRoutes);
app.use("/api/services", serviceRoutes);
app.use("/api/service-areas", serviceAreaRoutes);
app.use("/api/availability", availabilityRoutes);
app.use("/api/tracking", trackingRoutes);
app.use("/api/clinic-providers", clinicProviderRoutes);
app.use("/api/bookings", bookingRoutes);
app.use("/api/intro-calls", introCallRoutes);
app.use("/api/reception", receptionRoutes);
app.use("/api/home-visits", homeVisitRoutes);

if (staging) stagingWeb(app);

app.use((_req, res) => {
  res.status(404).json({ error: "Not Found" });
});

app.use(errorHandler);

app.listen({ port: PORT, ...(emulator ? { host: "127.0.0.1" } : {}) }, () => {
  console.log(`API server running on http://localhost:${PORT}`);
});

export default app;
