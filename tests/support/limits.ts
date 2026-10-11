// The corrected ten-repeat comparison passed with eight sockets per API origin.
// Uncapped callers reset under the same load; local somaxconn is 128, but kernel
// counters are unavailable, so accept-queue pressure remains an unproven cause.
export const AUTH_HTTP_MAX_SOCKETS = 8;
