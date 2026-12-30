import { ApiError } from "../../../common/errors/api-error.js";

export type Channel = "email" | "phone";

export function channelEnabled(channel: Channel) {
  const env = process.env;
  const settings =
    channel === "phone"
      ? [
          env.MSG91_AUTH_KEY,
          env.MSG91_TEMPLATE_ID,
          env.MSG91_SENDER_ID,
          env.VEDAPI_SMS_OTP_SECRET,
        ]
      : [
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
    [
      env.JWT_SECRET,
      env.JWT_REFRESH_SECRET,
      channel === "phone"
        ? env.VEDAPI_EMAIL_OTP_SECRET
        : env.VEDAPI_SMS_OTP_SECRET,
    ].includes(secret)
  )
    throw new Error(
      "Incomplete or invalid " + channel + " verification settings",
    );
  return true;
}

export function signupOptions() {
  return {
    phoneVerification: channelEnabled("phone"),
    emailVerification: channelEnabled("email"),
  };
}

export function requireDelivery(channel: Channel) {
  if (!channelEnabled(channel))
    throw new ApiError(
      503,
      "VERIFICATION_UNAVAILABLE",
      (channel === "email" ? "Email" : "Mobile") +
        " verification isn’t available here yet.",
    );
}

export async function deliver(channel: Channel, target: string, code: string) {
  const env = process.env;
  const sms = channel === "phone";
  const response = await fetch(
    sms
      ? "https://control.msg91.com/api/v5/flow"
      : "https://api.resend.com/emails",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: {
        "Content-Type": "application/json",
        accept: "application/json",
        ...(sms
          ? { authkey: env.MSG91_AUTH_KEY! }
          : { Authorization: "Bearer " + env.RESEND_API_KEY }),
      },
      body: JSON.stringify(
        sms
          ? {
              template_id: env.MSG91_TEMPLATE_ID,
              sender: env.MSG91_SENDER_ID,
              recipients: [{ mobiles: target.slice(1), OTP: code }],
            }
          : {
              from: env.VEDAPI_EMAIL_FROM,
              to: [target],
              subject: "Your Vedapi signup code",
              text:
                "Your Vedapi signup code is " +
                code +
                ". It expires in 10 minutes. Do not share it. If you did not request this, ignore this email.",
            },
      ),
    },
  );
  if (
    !response.ok ||
    (sms && ((await response.json()) as { type?: string }).type !== "success")
  )
    throw new Error("Delivery rejected");
}
