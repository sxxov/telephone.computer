import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Synthetic App Store signing for tests (P3-19). `store-fixtures/` holds three EC certificate chains made for
// tests, valid from 1969 to 2126 so a test clock may sit anywhere: `apple` (trusted by the API under test, with
// Apple's two marker extensions), `rogue` (the same shape under a root nobody trusts) and `unmarked` (a leaf
// the trusted intermediate signed without the marker). Their keys sign nothing real.
function read(name: string): string {
  return readFileSync(
    fileURLToPath(new URL(`./store-fixtures/${name}`, import.meta.url)),
    "utf8",
  );
}

function derOf(pem: string): Buffer {
  return Buffer.from(pem.replace(/-----[A-Z ]+-----|\s/g, ""), "base64");
}

/** The test root the API under test trusts in place of Apple Root CA - G3. */
export const APPLE_FIXTURE_ROOT: Uint8Array = derOf(read("apple-root.pem"));

export const BUNDLE_ID = "computer.telephone.messenger";
export const APPLE_PRODUCTS = ["space.monthly", "space.yearly"];

export type FixtureChain = "apple" | "rogue" | "unmarked";
const CHAINS: Record<FixtureChain, { certificates: string[]; key: string }> = {
  apple: {
    certificates: [
      "apple-leaf.pem",
      "apple-intermediate.pem",
      "apple-root.pem",
    ],
    key: "apple-leaf-key.pem",
  },
  rogue: {
    certificates: [
      "rogue-leaf.pem",
      "rogue-intermediate.pem",
      "rogue-root.pem",
    ],
    key: "rogue-leaf-key.pem",
  },
  unmarked: {
    certificates: [
      "apple-unmarked-leaf.pem",
      "apple-intermediate.pem",
      "apple-root.pem",
    ],
    key: "apple-unmarked-leaf-key.pem",
  },
};

type SignOptions = {
  chain?: FixtureChain;
  alg?: string;
  /** Replaces the payload after signing, so the signature no longer matches. */
  tamper?: Record<string, unknown>;
};

/** A compact JWS signed the way Apple signs its transactions and notifications. */
export function signAppleJws(
  payload: r<Record<string, unknown>>,
  options: r<SignOptions> = {},
): string {
  const chain = CHAINS[options.chain ?? "apple"];
  const header = Buffer.from(
    JSON.stringify({
      alg: options.alg ?? "ES256",
      x5c: chain.certificates.map((name) =>
        derOf(read(name)).toString("base64"),
      ),
    }),
  ).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = sign("sha256", Buffer.from(`${header}.${body}`), {
    key: createPrivateKey(read(chain.key)),
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  const shown =
    options.tamper === undefined
      ? body
      : Buffer.from(JSON.stringify({ ...payload, ...options.tamper })).toString(
          "base64url",
        );
  return `${header}.${shown}.${signature}`;
}

/** The fields of a signed transaction this server reads, for a subscription of `userId`. */
export function appleTransaction(
  userId: string,
  overrides: r<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    transactionId: "tx-1",
    originalTransactionId: "original-1",
    bundleId: BUNDLE_ID,
    productId: "space.monthly",
    type: "Auto-Renewable Subscription",
    environment: "Production",
    purchaseDate: 1000,
    signedDate: 1000,
    expiresDate: 1000 + 30 * 24 * 60 * 60 * 1000,
    appAccountToken: userId,
    ...overrides,
  };
}

type NotificationInput = {
  type: string;
  subtype?: string;
  uuid: string;
  signedDate: number;
  transaction: r<Record<string, unknown>>;
  renewal?: r<Record<string, unknown>>;
  status?: number;
};

/** An App Store Server Notification v2 payload, signed. */
export function appleNotification(
  input: r<NotificationInput>,
  options: r<SignOptions> = {},
): string {
  return signAppleJws(
    {
      notificationType: input.type,
      ...(input.subtype === undefined ? {} : { subtype: input.subtype }),
      notificationUUID: input.uuid,
      signedDate: input.signedDate,
      data: {
        environment: "Production",
        bundleId: BUNDLE_ID,
        signedTransactionInfo: signAppleJws(
          { signedDate: input.signedDate, ...input.transaction },
          options,
        ),
        ...(input.renewal === undefined
          ? {}
          : {
              signedRenewalInfo: signAppleJws(
                { signedDate: input.signedDate, ...input.renewal },
                options,
              ),
            }),
        ...(input.status === undefined ? {} : { status: input.status }),
      },
    },
    options,
  );
}
