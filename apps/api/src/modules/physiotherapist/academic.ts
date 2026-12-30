import { z } from "zod";
import { prisma } from "../../db.js";
import { ApiError } from "../../common/errors/api-error.js";
import { readAcademicRoll } from "./documents.js";
import { physiotherapistIdParamSchema } from "./schemas/physiotherapist.js";

export const academicReviewSchema = z.object({
  params: physiotherapistIdParamSchema.shape.params,
  body: z
    .object({
      source: z.enum(["UNIVERSITY_PORTAL", "REGISTRAR", "DIGILOCKER"]),
      passingYear: z.number().int().min(1950).max(new Date().getFullYear()),
      confirmed: z.literal(true),
      reviewedAt: z.string().datetime(),
    })
    .strict(),
});

type Review = z.infer<typeof academicReviewSchema.shape.body>;

// A manual academic decision is not a professional verification. No account status,
// registration details, sessions or booking eligibility are changed here.
export async function approveAcademicRecord(
  id: string,
  adminId: string,
  input: Review,
) {
  const applicant = await prisma.physiotherapist.findUnique({
    where: { id },
    select: {
      updatedAt: true,
      qualification: true,
      institution: true,
      graduationYear: true,
      academicRecord: { select: { reviewedAt: true } },
    },
  });
  if (!applicant)
    throw ApiError.notFound(
      "PHYSIOTHERAPIST_NOT_FOUND",
      "Application not found.",
    );
  if (
    applicant.updatedAt.toISOString() !== input.reviewedAt ||
    applicant.academicRecord?.reviewedAt
  )
    throw ApiError.conflict(
      "PROFILE_CHANGED",
      "The application changed. Refresh it before continuing.",
    );
  if (
    !applicant.qualification?.trim() ||
    !applicant.institution?.trim() ||
    !(await readAcademicRoll(id))?.trim()
  )
    throw ApiError.badRequest(
      "ACADEMIC_DETAILS_REQUIRED",
      "A qualification, institution and university roll number are required.",
    );
  if (
    applicant.graduationYear &&
    applicant.graduationYear !== input.passingYear
  )
    throw ApiError.badRequest(
      "YEAR_MISMATCH",
      "The passing year does not match the application. Check the university record before approving.",
    );

  const reviewedAt = new Date();
  const decision = {
    source: input.source,
    passingYear: input.passingYear,
    reviewerId: adminId,
    reviewedAt,
  };
  return prisma.$transaction(async (tx) => {
    const changed = await tx.physiotherapist.updateMany({
      where: {
        id,
        updatedAt: applicant.updatedAt,
        isActive: true,
        verificationStatus: "PENDING",
        user: {
          role: "PHYSIOTHERAPIST",
          accountStatus: "PENDING_VERIFICATION",
        },
      },
      data: { updatedAt: reviewedAt },
    });
    if (changed.count !== 1)
      throw ApiError.conflict(
        "PROFILE_CHANGED",
        "Only an active, pending application can be reviewed. Refresh and try again.",
      );
    if (applicant.academicRecord) {
      const updated = await tx.academicRecord.updateMany({
        where: { physiotherapistId: id, reviewedAt: null },
        data: decision,
      });
      if (updated.count !== 1)
        throw ApiError.conflict(
          "PROFILE_CHANGED",
          "An academic review was already saved.",
        );
    } else {
      // Older applications hold the roll number on their encrypted result.
      await tx.academicRecord.create({
        data: { physiotherapistId: id, ...decision },
      });
    }
    return { reviewedAt, source: input.source, passingYear: input.passingYear };
  });
}
