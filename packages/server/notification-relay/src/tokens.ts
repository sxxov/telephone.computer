import { digest } from "@server/common/platform/digest";
import { randomBytes, timingSafeEqual } from "node:crypto";

/** A random base64url token; the device gets it once and the relay keeps only its digest. */
export function newToken(bytes: number): string {
  return randomBytes(bytes).toString("base64url");
}

/** The digest an endpoint token is looked up by. */
export function endpointDigest(token: string): string {
  return digest("push_endpoint.v1", token);
}

/** The digest a manage token is checked against. */
export function manageDigest(token: string): string {
  return digest("push_manage.v1", token);
}

/** Compares two hex digests in constant time. */
export function sameDigest(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

/** The `Bearer` credential of an Authorization header. */
export function bearer(header: string | undefined): string | undefined {
  return /^Bearer ([^\s]+)$/.exec(header ?? "")?.[1];
}
