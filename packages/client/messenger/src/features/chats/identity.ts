/**
 * A name for the signed-in person's avatar, from their email: the part before
 * the "@", split at dots, underscores, dashes and plus signs, so that
 * "aisha.rahman@example.com" gives the initials "AR".
 */
export function nameOfEmail(email: string): string {
  const local = email.split("@")[0] ?? "";
  const words = local.split(/[._+-]+/u).filter((word: string) => word !== "");
  return words.length === 0 ? email : words.join(" ");
}
