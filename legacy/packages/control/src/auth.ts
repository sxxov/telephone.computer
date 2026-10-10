import { expo } from "@better-auth/expo";
import { betterAuth } from "better-auth";
import type { Kysely } from "kysely";

import type { ControlSchema } from "../../storage/src/control.js";

export interface AuthEmail {
  to: string;
  subject: "Verify your email" | "Reset your password";
  url: string;
}

export function createControlAuth(
  db: wr<Kysely<ControlSchema>>,
  baseURL: string,
  secret: string,
  deliver: r<(message: r<AuthEmail>) => Promise<void>>,
) {
  return betterAuth({
    database: { db, type: "sqlite", transaction: true },
    baseURL,
    secret,
    trustedOrigins: ["telephone-computer://"],
    plugins: [expo()],
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      sendVerificationEmail: async (
        payload: r<{ user: { email: string }; url: string }>,
      ) => {
        await deliver({
          to: payload.user.email,
          subject: "Verify your email",
          url: payload.url,
        });
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async (
        payload: r<{ user: { email: string }; url: string }>,
      ) => {
        await deliver({
          to: payload.user.email,
          subject: "Reset your password",
          url: payload.url,
        });
      },
    },
  });
}
