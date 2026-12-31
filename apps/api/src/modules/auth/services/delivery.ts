import { ApiError } from "../../../common/errors/api-error.js";
import { firebaseConfig } from "./firebase.js";

function emailEnabled() {
  const env = process.env;
  const settings = [
    env.RESEND_API_KEY,
    env.VEDAPI_EMAIL_FROM,
    env.VEDAPI_EMAIL_OTP_SECRET,
  ];
  if (!settings.some(Boolean)) return false;
  const secret = settings.at(-1);
  if (
    !settings.every((v) => v?.trim()) ||
    !secret ||
    secret.length < 32 ||
    [env.JWT_SECRET, env.JWT_REFRESH_SECRET].includes(secret)
  )
    throw new Error("Incomplete or invalid email verification settings");
  return true;
}

export function signupOptions() {
  const firebase = firebaseConfig();
  return {
    phoneVerification: !!firebase,
    emailVerification: emailEnabled(),
    firebase,
  };
}

export function requireDelivery() {
  if (!emailEnabled())
    throw new ApiError(
      503,
      "VERIFICATION_UNAVAILABLE",
      "Email verification isn’t available here yet.",
    );
}

export async function deliver(
  target: string,
  code: string,
  purpose: "signup" | "recovery" | "login",
) {
  const action =
    purpose === "signup"
      ? "signup"
      : purpose === "login"
        ? "sign-in"
        : "password reset";
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: {
      "Content-Type": "application/json",
      accept: "application/json",
      Authorization: "Bearer " + process.env.RESEND_API_KEY,
    },
    body: JSON.stringify({
      from: process.env.VEDAPI_EMAIL_FROM,
      to: [target],
      subject: "Your Vedapi " + action + " code",
      text:
        "Your Vedapi " +
        action +
        " code is " +
        code +
        ". It expires in 10 minutes. Do not share it. If you did not request this, ignore this email.",
    }),
  });
  if (!response.ok) throw new Error("Delivery rejected");
}
