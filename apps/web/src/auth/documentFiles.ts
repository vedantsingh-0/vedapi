import { ApiError } from "@/api/client";
export const accept = "application/pdf,image/jpeg,image/png";
async function read(file: FormDataEntryValue | null, required: boolean) {
  if (!(file instanceof File) || !file.size) {
    if (required)
      throw new ApiError(
        400,
        "DOCUMENT_REQUIRED",
        "Attach your registration certificate.",
      );
    return;
  }
  if (!accept.split(",").includes(file.type) || file.size > 2 * 1024 * 1024)
    throw new ApiError(
      400,
      "INVALID_DOCUMENT",
      "Use a PDF, JPG or PNG up to 2 MB per file.",
    );
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () =>
      reject(
        new ApiError(
          400,
          "READ_ERROR",
          "Could not read this file. Choose it again.",
        ),
      );
    reader.readAsDataURL(file);
  });
  return { mime: file.type, data };
}
export async function documents(data: FormData) {
  return {
    registration: await read(data.get("registration"), true),
    qualification: await read(data.get("degree"), false),
  };
}
