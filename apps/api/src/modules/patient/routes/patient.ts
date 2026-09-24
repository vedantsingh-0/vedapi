import { Router } from "express";
import {
  createPatientController,
  getPatientController,
  updatePatientController,
  archivePatientController,
  listPatientsController,
  addPatientAddressController,
  updatePatientAddressController,
  deletePatientAddressController,
  setDefaultPatientAddressController,
} from "@/modules/patient/controllers/patient.js";
import { validate } from "@/common/middleware/validate.js";
import { authenticate } from "@/modules/auth/middleware/auth.js";
import {
  createPatientSchema,
  updatePatientSchema,
  patientIdParamSchema,
  listPatientsQuerySchema,
  createPatientAddressSchema,
  updatePatientAddressSchema,
  patientAddressParamSchema,
} from "@/modules/patient/schemas/patient.js";

const router = Router();

// All patient routes require authentication
router.use(authenticate);

// Patient CRUD
router.post("/", validate(createPatientSchema), createPatientController);
router.get("/", validate(listPatientsQuerySchema), listPatientsController);
router.get("/:id", validate(patientIdParamSchema), getPatientController);
router.patch("/:id", validate(updatePatientSchema), updatePatientController);
router.delete("/:id", validate(patientIdParamSchema), archivePatientController); // soft delete = archive

// Patient Addresses
router.post("/:patientId/addresses", validate(createPatientAddressSchema), addPatientAddressController);
router.patch("/:patientId/addresses/:addressId", validate(updatePatientAddressSchema), updatePatientAddressController);
router.delete("/:patientId/addresses/:addressId", validate(patientAddressParamSchema), deletePatientAddressController);
router.post("/:patientId/addresses/:addressId/default", validate(patientAddressParamSchema), setDefaultPatientAddressController);

export default router;