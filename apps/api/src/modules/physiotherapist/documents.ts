import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "../../db.js";
import { ApiError } from "../../common/errors/api-error.js";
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
  .object({ registration: file, qualification: file.optional() })
  .strict();
const pendingSchema = z
  .object({
    email: z.string().email().max(254),
    password: z
      .string()
      .min(1)
      .max(100)
      .refine((s) => Buffer.byteLength(s) <= 72),
    documents: documentsSchema,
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
export function encryptDocuments(
  input: z.infer<typeof documentsSchema>,
  id: string,
) {
  return Object.entries(input).map(([name, f]) => {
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
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key(), iv);
    cipher.setAAD(aad(id, kind, f.mime));
    const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return {
      kind,
      mime: f.mime,
      encrypted: Buffer.concat([iv, cipher.getAuthTag(), data]),
    };
  });
}

export async function reviewDocuments(id: string) {
  const files = await prisma.professionalDocument.findMany({
    where: { physiotherapistId: id },
    select: { kind: true, mime: true, encrypted: true },
    orderBy: { kind: "desc" },
  });
  return files.map(({ kind, mime, encrypted: bytes }) => {
    const cipher = createDecipheriv(
      "aes-256-gcm",
      key(),
      bytes.subarray(0, 12),
    );
    cipher.setAAD(aad(id, kind, mime));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return {
      kind,
      mime,
      data: Buffer.concat([
        cipher.update(bytes.subarray(28)),
        cipher.final(),
      ]).toString("base64"),
    };
  });
}

export async function addMissingDocuments(body: unknown) {
  const data = pendingSchema.parse(body);
  const user = await prisma.user.findUnique({
    where: { email: data.email },
    select: {
      id: true,
      passwordHash: true,
      role: true,
      accountStatus: true,
      physiotherapist: { select: { id: true } },
    },
  });
  const id = user?.physiotherapist?.id;
  if (
    !user ||
    !id ||
    user.role !== "PHYSIOTHERAPIST" ||
    user.accountStatus !== "PENDING_VERIFICATION" ||
    !(await verifyPassword(data.password, user.passwordHash))
  ) {
    throw ApiError.unauthorized(
      "INVALID_APPLICATION",
      "Check the original application email and password.",
    );
  }
  const files = encryptDocuments(data.documents, id);
  await prisma.$transaction(async (tx) => {
    const updated = await tx.physiotherapist.updateMany({
      where: {
        id,
        userId: user.id,
        verificationStatus: "PENDING",
        isActive: true,
        documents: { none: {} },
        user: {
          accountStatus: "PENDING_VERIFICATION",
          role: "PHYSIOTHERAPIST",
          passwordHash: user.passwordHash,
        },
      },
      data: { updatedAt: new Date() },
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
