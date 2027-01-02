import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../../db.js";
import { ApiError } from "../../common/errors/api-error.js";
import { authenticate } from "../auth/middleware/auth.js";
import { authorize } from "../auth/middleware/rbac.js";
import type { AccessTokenPayload } from "../auth/utils/tokens.js";
import { homeStart } from "../availability/services/india-time.js";
import { handle } from "../intro-call/routes.js";

const router = Router();
router.use(
  authenticate,
  authorize("PLATFORM_ADMIN", "RECEPTIONIST"),
  (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  },
);
const scope = (user: AccessTokenPayload): Prisma.BookingWhereInput => {
  if (user.role === "PLATFORM_ADMIN") return {};
  if (!user.clinicId) throw ApiError.forbidden("NO_CLINIC", "Clinic required.");
  return {
    clinicId: user.clinicId,
    physiotherapist: { clinicId: user.clinicId },
  };
};
const open = ["REQUESTED", "ACCEPTED", "CONFIRMED", "COMPLETED"] as const;
const select = {
  id: true,
  patientId: true,
  scheduledStart: true,
  status: true,
  visitType: true,
  physiotherapist: { select: { id: true, displayName: true } },
  commissionEntries: { orderBy: { version: "asc" } },
} satisfies Prisma.BookingSelect;
type Visit = Prisma.BookingGetPayload<{ select: typeof select }>;
function statement(visit: Visit) {
  const { commissionEntries: entries, ...booking } = visit;
  let fee: number | null = null;
  let paid = 0;
  for (const entry of entries) {
    if (entry.kind === "FEE") fee = entry.amountPaise;
    if (entry.kind === "PAYMENT") paid += entry.amountPaise;
    if (entry.kind === "REVERSAL") paid -= entry.amountPaise;
  }
  // Fees are stored in paise. Round 20% to the nearest paisa, never use floats for balances.
  const commission =
    visit.status === "COMPLETED" && fee !== null
      ? Math.floor((fee + 2) / 5)
      : null;
  return {
    ...booking,
    fee,
    paid,
    commission,
    due: commission === null ? null : commission - paid,
    version: entries.length,
    entries,
  };
}

const filter = z
  .object({
    month: z
      .string()
      .regex(/^20\d\d-(0[1-9]|1[0-2])$/)
      .optional(),
    search: z.string().trim().max(100).optional(),
    view: z.enum(["completed", "upcoming"]).default("completed"),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    export: z.literal("csv").optional(),
  })
  .strict();

router.get(
  "/",
  handle(async (req, res) => {
    const user = req.user!;
    const admin = user.role === "PLATFORM_ADMIN";
    const query = filter.parse(req.query);
    if (!admin && (query.export || query.view === "completed"))
      throw ApiError.forbidden(
        "ADMIN_ONLY",
        "Commission reports require an admin.",
      );
    const month = query.month;
    const start = month ? homeStart(month + "-01", "00:00") : undefined;
    const nextMonth = month
      ? new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1))
      : undefined;
    const end = nextMonth
      ? homeStart(nextMonth.toISOString(), "00:00")
      : undefined;
    const where: Prisma.BookingWhereInput = {
      ...scope(user),
      status:
        query.view === "completed"
          ? "COMPLETED"
          : { in: ["REQUESTED", "ACCEPTED", "CONFIRMED"] },
      ...(start && { scheduledStart: { gte: start, lt: end } }),
      ...(query.search && {
        OR: [
          { id: { contains: query.search } },
          { patientId: { contains: query.search } },
          {
            physiotherapist: {
              displayName: { contains: query.search, mode: "insensitive" },
            },
          },
        ],
      }),
    };
    const limit = query.export ? 5000 : 25;
    const visits = await prisma.booking.findMany({
      where,
      select,
      orderBy: [{ scheduledStart: "desc" }, { id: "desc" }],
      take: limit + 1,
      skip: query.export ? 0 : (query.page - 1) * limit,
    });
    if (query.export && visits.length > limit)
      throw ApiError.badRequest(
        "EXPORT_LIMIT",
        "Choose one month or a specific physiotherapist.",
      );
    const items = visits.slice(0, limit).map(statement);
    if (admin) {
      res.json({ items, more: visits.length > limit });
    } else {
      // Reception staff can quote a fee but cannot see settlement history.
      res.json({
        items: items.map(
          ({
            id,
            patientId,
            scheduledStart,
            status,
            visitType,
            physiotherapist,
            fee,
            version,
          }) => ({
            id,
            patientId,
            scheduledStart,
            status,
            visitType,
            physiotherapist,
            fee,
            version,
          }),
        ),
        more: visits.length > limit,
      });
    }
  }),
);

const amount = z.number().int().min(1).max(100000000);
const version = z.number().int().min(0).max(2147483646);
const reason = z.string().trim().min(3).max(240);
const action = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("FEE"),
      version,
      amount,
      reason: reason.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("PAYMENT"),
      version,
      amount,
      method: z.enum(["CASH", "UPI"]),
      reference: z.string().trim().min(3).max(80).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("REVERSAL"),
      version,
      reverses: version.positive(),
      reason,
    })
    .strict(),
]);

const stale = () =>
  ApiError.conflict(
    "STALE_RECORD",
    "This record changed. Refresh before saving again.",
  );
router.post(
  "/:id",
  handle(async (req, res) => {
    const user = req.user!;
    const admin = user.role === "PLATFORM_ADMIN";
    const id = z.string().cuid().parse(req.params.id);
    const input = action.parse(req.body);
    if (!admin && input.kind !== "FEE")
      throw ApiError.forbidden(
        "ADMIN_ONLY",
        "Only admins can record commission payments.",
      );
    try {
      await prisma.$transaction(async (tx) => {
        // Serialize changes and recheck the current booking after any concurrent reassignment.
        await tx.$queryRaw`SELECT id FROM public.bookings WHERE id = ${id} FOR UPDATE`;
        const row = await tx.booking.findFirst({
          where: { id, ...scope(user), status: { in: [...open] } },
          select,
        });
        if (!row || (!admin && row.status === "COMPLETED"))
          throw ApiError.notFound("VISIT_UNAVAILABLE", "Visit unavailable.");
        const current = statement(row);
        if (current.version !== input.version) throw stale();
        const data = {
          bookingId: id,
          version: input.version + 1,
          actorId: user.sub,
        };
        if (input.kind === "FEE") {
          if (current.fee !== null && (!admin || !input.reason))
            throw ApiError.forbidden(
              "FEE_LOCKED",
              "An admin must give a reason to change the fee.",
            );
          if (
            input.amount === current.fee ||
            Math.floor((input.amount + 2) / 5) < current.paid
          )
            throw ApiError.conflict(
              "INVALID_FEE",
              "Choose a different fee that covers the commission already received.",
            );
          await tx.commissionEntry.create({
            data: {
              ...data,
              kind: input.kind,
              amountPaise: input.amount,
              reason: input.reason,
            },
          });
          return;
        }
        if (current.due === null)
          throw ApiError.conflict(
            "NOT_DUE",
            "Complete the visit and enter its final fee first.",
          );
        if (input.kind === "PAYMENT") {
          if (input.amount > current.due)
            throw ApiError.conflict(
              "OVERPAYMENT",
              "Amount exceeds the outstanding commission.",
            );
          if (input.method === "UPI" && !input.reference)
            throw ApiError.badRequest(
              "REFERENCE_REQUIRED",
              "Enter a UPI reference.",
            );
          if (
            input.reference &&
            current.entries.some(
              (e) =>
                e.kind === "PAYMENT" &&
                e.reference === input.reference &&
                !current.entries.some((r) => r.reverses === e.version),
            )
          )
            throw ApiError.conflict(
              "DUPLICATE_PAYMENT",
              "This reference was already recorded for this visit.",
            );
          await tx.commissionEntry.create({
            data: {
              ...data,
              kind: input.kind,
              amountPaise: input.amount,
              method: input.method,
              reference: input.reference,
            },
          });
          return;
        }
        const payment = current.entries.find(
          (e) => e.kind === "PAYMENT" && e.version === input.reverses,
        );
        if (
          !payment ||
          current.entries.some((e) => e.reverses === input.reverses)
        )
          throw ApiError.conflict(
            "INVALID_REVERSAL",
            "This payment is missing or already reversed.",
          );
        await tx.commissionEntry.create({
          data: {
            ...data,
            kind: input.kind,
            amountPaise: payment.amountPaise,
            reason: input.reason,
            reverses: payment.version,
          },
        });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ["P2002", "P2034"].includes(error.code)
      )
        throw stale();
      throw error;
    }
    res.status(204).end();
  }),
);
export default router;
