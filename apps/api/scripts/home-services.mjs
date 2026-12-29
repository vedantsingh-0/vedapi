export const homeServices = [
  "Knee rehabilitation",
  "Shoulder mobility",
  "Back pain care",
  "Post-surgery recovery",
  "Sports rehabilitation",
  "Neck pain care",
  "Ankle and foot rehabilitation",
  "Wrist and elbow care",
  "Balance and mobility",
  "Senior mobility support",
  "Neurological rehabilitation",
].map((name) => ({
  name,
  slug: name.toLowerCase().replaceAll(" ", "-"),
  visitType: "HOME_VISIT",
}));

// Add missing catalog entries without changing existing services or provider qualifications.
export async function installHomeServices(tx) {
  await tx.service.createMany({ data: homeServices, skipDuplicates: true });
  return tx.service.findMany({
    where: {
      name: { in: homeServices.map((s) => s.name) },
      visitType: "HOME_VISIT",
      isActive: true,
    },
    select: { id: true },
  });
}
