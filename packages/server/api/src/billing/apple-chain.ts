import { X509Certificate, verify } from "node:crypto";

/**
 * Apple signs every App Store transaction, renewal record and notification as a compact JWS (ES256) whose
 * header carries the signing chain in `x5c`: Apple's leaf certificate, its intermediate and Apple's root. The
 * proof is the chain, not a shared secret: the root must be one the caller trusts, each certificate must be
 * issued by the next and valid when the JWS was signed, and the leaf and the intermediate must carry Apple's
 * marker extensions, which separate Apple's App Store signing certificates from its other ones.
 */

// DER of the extension OIDs Apple puts on the App Store signing certificates (the same checks Apple's own server
// libraries make): 1.2.840.113635.100.6.11.1 on the leaf and 1.2.840.113635.100.6.2.1 on the intermediate.
const LEAF_MARKER = Buffer.from("060a2a864886f76364060b01", "hex");
const INTERMEDIATE_MARKER = Buffer.from("060a2a864886f76364060201", "hex");

/** The signed bytes of a compact JWS, its header and payload as JSON, and its signature. */
export type CompactJws = {
  signingInput: Buffer;
  header: unknown;
  payload: unknown;
  signature: Buffer;
};

/** Why a JWS was not accepted; logged as a code, never the token. */
export type JwsRefusal =
  | "malformed"
  | "algorithm"
  | "chain"
  | "untrusted_root"
  | "expired_certificate"
  | "signature"
  | "future_date";

export type JwsCheck =
  | { kind: "verified"; payload: unknown }
  | { kind: "refused"; reason: JwsRefusal };

/** Splits a compact JWS and reads its JSON header and payload; null when it is not one. */
function decodeCompactJws(token: string): CompactJws | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts as [string, string, string];
  try {
    return {
      signingInput: Buffer.from(`${header}.${payload}`, "ascii"),
      header: JSON.parse(Buffer.from(header, "base64url").toString("utf8")),
      payload: JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
      signature: Buffer.from(signature, "base64url"),
    };
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The certificates in the header's `x5c` (base64 DER, leaf first), or null when the header has none to read. */
function chainOf(header: unknown): X509Certificate[] | null {
  if (!isRecord(header) || !Array.isArray(header.x5c)) return null;
  const encoded: unknown[] = header.x5c;
  if (encoded.length !== 3 || !encoded.every((one) => typeof one === "string"))
    return null;
  try {
    return (encoded as string[]).map(
      (one) => new X509Certificate(Buffer.from(one, "base64")),
    );
  } catch (error) {
    // Node's crypto errors carry a code; any other error is not about the certificate.
    if (error instanceof Error && "code" in error) return null;
    throw error;
  }
}

/** Checks the chain at `at`: null when it is Apple's, else why not. */
function chainFault(
  chain: readonly X509Certificate[],
  roots: readonly X509Certificate[],
  at: Date,
): JwsRefusal | null {
  const [leaf, intermediate, root] = chain as [
    X509Certificate,
    X509Certificate,
    X509Certificate,
  ];
  if (!roots.some((trusted) => trusted.raw.equals(root.raw)))
    return "untrusted_root";
  if (
    !leaf.checkIssued(intermediate) ||
    !leaf.verify(intermediate.publicKey) ||
    !intermediate.checkIssued(root) ||
    !intermediate.verify(root.publicKey) ||
    !root.verify(root.publicKey) ||
    !leaf.raw.includes(LEAF_MARKER) ||
    !intermediate.raw.includes(INTERMEDIATE_MARKER)
  )
    return "chain";
  const valid = chain.every(
    (one) =>
      one.validFromDate.getTime() <= at.getTime() &&
      at.getTime() <= one.validToDate.getTime(),
  );
  return valid ? null : "expired_certificate";
}

type VerifierOptions = {
  /** Apple's root certificates (DER) the proof must end at; tests pass their own. */
  roots: readonly Uint8Array[];
  now: () => number;
  /** How far ahead of `now` a signed date may be. */
  skewMs: number;
};

/**
 * Verifies an Apple-signed compact JWS and returns its payload. The certificates are checked at the time the
 * payload says it was signed (capped at now), as Apple's libraries do without online checks, because a
 * certificate that has since expired still proves what it signed; a payload dated ahead of now is refused.
 * The payload is read before the signature is checked only to learn that date; nothing else uses it until the
 * signature holds.
 */
export function createAppleJwsVerifier(options: r<VerifierOptions>) {
  const roots = options.roots.map((one) => new X509Certificate(one));
  return (token: string): JwsCheck => {
    const jws = decodeCompactJws(token);
    if (jws === null) return { kind: "refused", reason: "malformed" };
    if (!isRecord(jws.header) || jws.header.alg !== "ES256")
      return { kind: "refused", reason: "algorithm" };
    const chain = chainOf(jws.header);
    if (chain === null) return { kind: "refused", reason: "chain" };
    const now = options.now();
    const signedDate =
      isRecord(jws.payload) && typeof jws.payload.signedDate === "number"
        ? jws.payload.signedDate
        : now;
    if (signedDate > now + options.skewMs)
      return { kind: "refused", reason: "future_date" };
    const fault = chainFault(chain, roots, new Date(Math.min(signedDate, now)));
    if (fault !== null) return { kind: "refused", reason: fault };
    const signed = verify(
      "sha256",
      jws.signingInput,
      { key: chain[0]!.publicKey, dsaEncoding: "ieee-p1363" },
      jws.signature,
    );
    return signed
      ? { kind: "verified", payload: jws.payload }
      : { kind: "refused", reason: "signature" };
  };
}
export type AppleJwsVerifier = ReturnType<typeof createAppleJwsVerifier>;
