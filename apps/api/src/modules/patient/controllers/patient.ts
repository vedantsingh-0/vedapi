import { Request, Response, NextFunction } from "express";
import {
  createPatient,
  getPatientById,
  getPatientRecordForView,
  updatePatient,
  archivePatient,
  listPatients,
  addPatientAddress,
  updatePatientAddress,
  deletePatientAddress,
  setDefaultPatientAddress,
} from "@/modules/patient/services/patient.js";
import { ApiError } from "@/common/errors/api-error.js";
import { getCurrentUserId, getCurrentUserRole, getCurrentUserClinicId } from "@/modules/auth/middleware/rbac.js";

function getReqUser(req: Request): { sub: string; role: string; clinicId: string | null } {
  const userId = getCurrentUserId(req);
  const role = getCurrentUserRole(req);
  const clinicId = getCurrentUserClinicId(req);

  if (!userId || !role) {
    throw ApiError.unauthorized("UNAUTHORIZED", "Authentication required");
  }

  return { sub: userId, role, clinicId };
}

export async function createPatientController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const patient = await createPatient(req.body, reqUser);
    res.status(201).json({ patient });
  } catch (error) {
    next(error);
  }
}

export async function getPatientController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    // Fail-closed, audited read: a non-self (privileged) read only returns
    // patient data after its PATIENT_VIEW audit row commits; otherwise 503.
    const patient = await getPatientRecordForView(req.params.id, reqUser, req.id ?? null);
    res.json({ patient });
  } catch (error) {
    next(error);
  }
}

export async function updatePatientController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const patient = await updatePatient(req.params.id, req.body, reqUser);
    res.json({ patient });
  } catch (error) {
    next(error);
  }
}

export async function archivePatientController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const patient = await archivePatient(req.params.id, reqUser);
    res.json({ patient });
  } catch (error) {
    next(error);
  }
}

export async function listPatientsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await listPatients(req.query as any, reqUser);
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function addPatientAddressController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const address = await addPatientAddress(req.params.patientId, req.body, reqUser);
    res.status(201).json({ address });
  } catch (error) {
    next(error);
  }
}

export async function updatePatientAddressController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const address = await updatePatientAddress(req.params.patientId, req.params.addressId, req.body, reqUser);
    res.json({ address });
  } catch (error) {
    next(error);
  }
}

export async function deletePatientAddressController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    await deletePatientAddress(req.params.patientId, req.params.addressId, reqUser);
    res.json({ message: "Address deleted" });
  } catch (error) {
    next(error);
  }
}

export async function setDefaultPatientAddressController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const address = await setDefaultPatientAddress(req.params.patientId, req.params.addressId, reqUser);
    res.json({ address });
  } catch (error) {
    next(error);
  }
}