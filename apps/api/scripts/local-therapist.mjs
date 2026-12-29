import "dotenv/config";
import { installHomeServices, homeServices } from "./home-services.mjs";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { DayOfWeek, PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const url = new URL(process.env.DATABASE_URL);
if (
  process.env.NODE_ENV !== "development" ||
  url.host !== "127.0.0.1:55432" ||
  url.username !== "vedapi_local" ||
  url.pathname !== "/vedapi_local"
) {
  throw new Error(
    "This fixture only runs on the isolated Vedapi development database.",
  );
}
const db = new PrismaClient();
const email = "therapist@example.test";
const password = randomBytes(24).toString("base64url");
const file = "../../.vedapi-local/therapist-login.txt";
async function addClinic(tx, profile) {
  const clinic = await tx.clinic.upsert({
    where: { slug: "vedapi-demo-clinic" },
    update: {},
    create: {
      name: "Vedapi Demo Clinic",
      slug: "vedapi-demo-clinic",
      address: "Sample clinic, Lanka",
      city: "Varanasi",
      state: "Uttar Pradesh",
      postalCode: "221005",
    },
  });
  if (profile.clinicId && profile.clinicId !== clinic.id)
    throw new Error("The demo provider belongs to another clinic.");
  await tx.physiotherapist.update({
    where: { id: profile.id },
    data: { clinicId: clinic.id },
  });
  await tx.user.update({
    where: { id: profile.userId },
    data: { clinicId: clinic.id },
  });
  const services = homeServices.map((s) => ({
    name: s.name + " (Clinic)",
    slug: s.slug + "-clinic",
    visitType: "CLINIC_VISIT",
  }));
  await tx.service.createMany({ data: services, skipDuplicates: true });
  const clinicServices = await tx.service.findMany({
    where: {
      slug: { in: services.map((s) => s.slug) },
      visitType: "CLINIC_VISIT",
    },
    select: { id: true },
  });
  await tx.physiotherapistService.createMany({
    data: clinicServices.map((s) => ({
      serviceId: s.id,
      physiotherapistId: profile.id,
    })),
    skipDuplicates: true,
  });
}
try {
  if (process.argv[2] === "--update-catalog") {
    await db.$transaction(async (tx) => {
      const profile = await tx.physiotherapist.findFirstOrThrow({
        where: { user: { email }, verificationStatus: "VERIFIED" },
      });
      await addClinic(tx, profile);
      await tx.serviceArea.updateMany({
        where: { physiotherapistId: profile.id, name: "Lanka", city: "Varanasi", postalCode: "221005" },
        data: { name: "Varanasi pilot", postalCode: null },
      });
      const catalog = await installHomeServices(tx);
      await tx.physiotherapistService.createMany({
        data: catalog.map((s) => ({
          physiotherapistId: profile.id,
          serviceId: s.id,
        })),
        skipDuplicates: true,
      });
    });
    console.log("Local demo treatment catalog updated.");
  } else {
    if ((await db.user.count()) || (await db.service.count()))
      throw new Error("Local setup requires an empty database.");
    const passwordHash = await bcrypt.hash(password, 12);
    await db.$transaction(async (tx) => {
      const service = await tx.service.create({
        data: {
          name: "Home physiotherapy",
          slug: "home-physiotherapy",
          visitType: "HOME_VISIT",
        },
      });
      const additional = await installHomeServices(tx);
      await tx.user.create({
        data: {
          name: "Ananya Rao",
          email,
          passwordHash,
          role: "PHYSIOTHERAPIST",
          accountStatus: "ACTIVE",
          physiotherapist: {
            create: {
              displayName: "Ananya Rao",
              verificationStatus: "VERIFIED",
              verifiedAt: new Date(),
              services: {
                create: [service, ...additional].map((s) => ({
                  serviceId: s.id,
                })),
              },
              serviceAreas: {
                create: {
                  name: "Varanasi pilot",
                  city: "Varanasi",
                  state: "Uttar Pradesh",
                },
              },
              availabilitySlots: {
                create: Object.values(DayOfWeek).map((dayOfWeek) => ({
                  dayOfWeek,
                  startTime: "09:00",
                  endTime: "18:00",
                })),
              },
            },
          },
        },
      });
      await addClinic(
        tx,
        await tx.physiotherapist.findFirstOrThrow({
          where: { user: { email } },
        }),
      );
      writeFileSync(
        file,
        "Email: " + email + "\nPassword: " + password + "\n",
        {
          mode: 0o600,
          flag: "wx",
        },
      );
    });
    console.log(
      "Test therapist created. Login details: .vedapi-local/therapist-login.txt",
    );
  }
} finally {
  await db.$disconnect();
}
