import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import authRoutes from "./modules/auth/routes/auth.js";
import patientRoutes from "./modules/patient/routes/patient.js";
import physiotherapistRoutes from "./modules/physiotherapist/routes/physiotherapist.js";
import specialtyRoutes from "./modules/specialty/routes/specialty.js";
import serviceRoutes from "./modules/service/routes/service.js";
import serviceAreaRoutes from "./modules/service-area/routes/service-area.js";
import availabilityRoutes from "./modules/availability/routes/availability.js";
import bookingRoutes from "./modules/booking/routes/booking.js";
import homeVisitRoutes from "./modules/home-visit/routes/home-visit.js";
import { errorHandler } from "./common/middleware/error-handler.js";
import { correlationId } from "./common/middleware/correlation-id.js";

const app = express();
const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;

app.use(helmet());
app.use(
  cors({
    origin: process.env.WEB_URL || "http://localhost:5173",
    credentials: true,
  }),
);
app.use(morgan("dev"));
app.use(express.json());
app.use(correlationId);

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.use("/api/auth", authRoutes);
app.use("/api/patients", patientRoutes);
app.use("/api/physiotherapists", physiotherapistRoutes);
app.use("/api/specialties", specialtyRoutes);
app.use("/api/services", serviceRoutes);
app.use("/api/service-areas", serviceAreaRoutes);
app.use("/api/availability", availabilityRoutes);
app.use("/api/bookings", bookingRoutes);
app.use("/api/home-visits", homeVisitRoutes);

app.use((_req, res) => {
  res.status(404).json({ error: "Not Found" });
});

app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`API server running on http://localhost:${PORT}`);
});

export default app;
