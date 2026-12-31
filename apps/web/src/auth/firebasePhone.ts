import { deleteApp, initializeApp } from "firebase/app";
import {
  initializeAuth,
  inMemoryPersistence,
  connectAuthEmulator,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signOut,
} from "firebase/auth";
import { api } from "@/api/client";

export type PhoneConfig = {
  mode: "emulator" | "test" | "pilot";
  apiKey: string;
  projectId: string;
  appId?: string;
  authDomain?: string;
};

export async function startPhone(
  config: PhoneConfig,
  contact: string,
  container: HTMLElement,
) {
  const phone = "+91" + contact.replace(/[ -]/g, "").slice(-10);
  await api.post("/api/auth/phone-check", { phone }, false);
  const { mode, ...options } = config;
  const app = initializeApp(options, "vedapi-signup-" + crypto.randomUUID());
  const auth = initializeAuth(app, { persistence: inMemoryPersistence });
  let verifier: RecaptchaVerifier | undefined;
  try {
    if (mode === "emulator") {
      if (!["localhost", "127.0.0.1"].includes(location.hostname))
        throw new Error("Local emulator only");
      connectAuthEmulator(auth, "http://127.0.0.1:9099", {
        disableWarnings: true,
      });
    }
    verifier = new RecaptchaVerifier(auth, container, { size: "invisible" });
    const confirmation = await signInWithPhoneNumber(auth, phone, verifier);
    let token: string | undefined;
    return {
      async confirm(code: string) {
        // Permit retrying a failed Vedapi submission with the same proof in memory only.
        if (token) return token;
        const result = await confirmation.confirm(code);
        try {
          token = await result.user.getIdToken();
          return token;
        } finally {
          await signOut(auth);
        }
      },
      dispose: () => {
        void deleteApp(app);
      },
    };
  } catch (error) {
    await deleteApp(app);
    throw error;
  } finally {
    verifier?.clear();
  }
}
