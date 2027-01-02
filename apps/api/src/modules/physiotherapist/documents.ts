import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { proofFields, passwordInput } from "../auth/schemas/contact.js";
import { z } from "zod";
import { prisma } from "../../db.js";
import { ApiError } from "../../common/errors/api-error.js";
import { checkCode, consumeCode } from "../auth/services/verification.js";
import { verifyPassword } from "../auth/utils/password.js";

const signatures = {
  "application/pdf": "255044462d",
  "image/png": "89504e470d0a1a0a",
  "image/jpeg": "ffd8ff",
};
const file = z
  .object({
    mime: z.enum(["application/pdf", "image/png", "image/jpeg"]),
    data: z
      .string()
      .min(4)
      .max(2796204)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict();
export const documentsSchema = z
  .object({ registration: file.optional(), qualification: file.optional() })
  .strict();
const pendingSchema = z
  .object({
    ...proofFields,
    password: passwordInput,
    licenseNumber: z.string().trim().min(3).max(100).optional(),
    documents: z
      .object({ registration: file, qualification: file.optional() })
      .strict(),
  })
  .strict();

function key() {
  const secret = Buffer.from(process.env.VEDAPI_DOCUMENT_KEY ?? "", "base64");
  if (secret.length !== 32)
    throw ApiError.internal(
      "DOCUMENT_STORAGE",
      "Document storage is unavailable.",
    );
  return secret;
}
function aad(id: string, kind: string, mime: string) {
  return Buffer.from(JSON.stringify([id, kind, mime]));
}
function encrypt(bytes: Buffer, id: string, kind: string, mime: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(aad(id, kind, mime));
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

function decrypt(bytes: Buffer, id: string, kind: string, mime: string) {
  const cipher = createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, 12));
  cipher.setAAD(aad(id, kind, mime));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]);
}

// New applications without an uploaded result must not fabricate a document.
export function sealAcademicRoll(roll: string, id: string) {
  return encrypt(Buffer.from(roll), id, "ACADEMIC_ROLL", "text/plain");
}

export async function readAcademicRoll(id: string) {
  const record = await prisma.academicRecord.findUnique({
    where: { physiotherapistId: id },
    select: { encryptedRollNumber: true },
  });
  if (record?.encryptedRollNumber)
    return decrypt(
      record.encryptedRollNumber,
      id,
      "ACADEMIC_ROLL",
      "text/plain",
    ).toString("utf8");
  const result = await prisma.professionalDocument.findUnique({
    where: {
      physiotherapistId_kind: { physiotherapistId: id, kind: "QUALIFICATION" },
    },
    select: { encryptedRollNumber: true, mime: true },
  });
  return result?.encryptedRollNumber
    ? decrypt(
        result.encryptedRollNumber,
        id,
        "ROLL_NUMBER",
        result.mime,
      ).toString("utf8")
    : undefined;
}

export function encryptDocuments(
  input: z.infer<typeof documentsSchema>,
  id: string,
  rollNumber?: string,
) {
  return Object.entries(input)
    .filter(([, v]) => v !== undefined)
    .map(([name, f]) => {
      const bytes = Buffer.from(f.data, "base64");
      if (
        bytes.length > 2 * 1024 * 1024 ||
        bytes.toString("base64") !== f.data ||
        !bytes.subarray(0, 8).toString("hex").startsWith(signatures[f.mime])
      ) {
        throw ApiError.badRequest(
          "INVALID_DOCUMENT",
          "Choose a PDF, PNG or JPEG of up to 2 MB per file.",
        );
      }
      const kind = name.toUpperCase();
      return {
        kind,
        mime: f.mime,
        encrypted: encrypt(bytes, id, kind, f.mime),
        encryptedRollNumber:
          kind === "QUALIFICATION" && rollNumber
            ? encrypt(Buffer.from(rollNumber), id, "ROLL_NUMBER", f.mime)
            : null,
      };
    });
}

export async function reviewDocuments(id: string) {
  const files = await prisma.professionalDocument.findMany({
    where: { physiotherapistId: id },
    select: {
      kind: true,
      mime: true,
      encrypted: true,
      encryptedRollNumber: true,
    },
    orderBy: { kind: "desc" },
  });
  return files.map(({ kind, mime, encrypted, encryptedRollNumber }) => ({
    kind,
    mime,
    data: decrypt(encrypted, id, kind, mime).toString("base64"),
    ...(encryptedRollNumber
      ? {
          rollNumber: decrypt(
            encryptedRollNumber,
            id,
            "ROLL_NUMBER",
            mime,
          ).toString("utf8"),
        }
      : {}),
  }));
}

export async function addMissingDocuments(body: unknown) {
  const data = pendingSchema.parse(body);
  const proof = await checkCode(data.email, data.emailCode, "documents");
  const user = await prisma.user.findUnique({
    where: { email: data.email },
    select: {
      id: true,
      passwordHash: true,
      emailVerified: true,
      authVersion: true,
      role: true,
      accountStatus: true,
      physiotherapist: { select: { id: true, licenseNumber: true } },
    },
  });
  const id = user?.physiotherapist?.id;
  const valid = await verifyPassword(data.password, user?.passwordHash);
  if (
    !user ||
    !id ||
    user.role !== "PHYSIOTHERAPIST" ||
    user.accountStatus !== "PENDING_VERIFICATION" ||
    !valid
  ) {
    throw ApiError.unauthorized(
      "INVALID_APPLICATION",
      "Check the original application contact and password.",
    );
  }
  const existing = user.physiotherapist?.licenseNumber;
  if (!existing && !data.licenseNumber)
    throw ApiError.badRequest(
      "REGISTRATION_REQUIRED",
      "Enter the registration number on your certificate.",
    );
  if (existing && data.licenseNumber && data.licenseNumber !== existing)
    throw ApiError.badRequest(
      "NUMBER_MISMATCH",
      "Use your original registration number or contact Vedapi to correct it.",
    );
  const files = encryptDocuments(data.documents, id);
  await prisma.$transaction(async (tx) => {
    await consumeCode(tx, proof);
    const current = await tx.user.updateMany({
      where: {
        id: user.id,
        email: data.email,
        authVersion: user.authVersion,
        emailVerified: user.emailVerified,
        accountStatus: "PENDING_VERIFICATION",
        role: "PHYSIOTHERAPIST",
      },
      data: { emailVerified: user.emailVerified ?? new Date() },
    });
    if (!current.count)
      throw ApiError.conflict(
        "UPLOAD_CLOSED",
        "This application has changed. Please try again.",
      );
    const updated = await tx.physiotherapist.updateMany({
      where: {
        id,
        userId: user.id,
        verificationStatus: "PENDING",
        isActive: true,
        licenseNumber: existing ?? null,
        documents: { none: { kind: "REGISTRATION" } },
        user: {
          accountStatus: "PENDING_VERIFICATION",
          role: "PHYSIOTHERAPIST",
          passwordHash: user.passwordHash,
        },
      },
      data: {
        updatedAt: new Date(),
        licenseNumber: existing ?? data.licenseNumber,
      },
    });
    if (!updated.count)
      throw ApiError.conflict(
        "UPLOAD_CLOSED",
        "This application is no longer awaiting documents. Contact the administrator.",
      );
    await tx.professionalDocument.createMany({
      data: files.map((f) => ({ ...f, physiotherapistId: id })),
    });
  });
}
