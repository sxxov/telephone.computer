export function isLeaseGuardFailure(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if (
    "code" in error &&
    "message" in error &&
    (error.code === "SQLITE_CONSTRAINT_CHECK" ||
      error.code === "SQLITE_CONSTRAINT") &&
    typeof error.message === "string" &&
    /CHECK constraint failed: lease_valid\b/.test(error.message)
  )
    return true;
  return (
    "cause" in error &&
    error.cause !== error &&
    isLeaseGuardFailure(error.cause)
  );
}

export function isFencingConflict(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if (
    "code" in error &&
    "message" in error &&
    (error.code === "SQLITE_CONSTRAINT_UNIQUE" ||
      error.code === "SQLITE_CONSTRAINT") &&
    typeof error.message === "string" &&
    /UNIQUE constraint failed: jobs\.tenant_id, jobs\.chat_key\b/.test(
      error.message,
    )
  )
    return true;
  return (
    "cause" in error && error.cause !== error && isFencingConflict(error.cause)
  );
}
