import { type } from "arktype";

export const MAX_UPLOAD_BATCH_BYTES = 1_048_576;
export const HexSha256 = type("string")
  .matching(/^[0-9a-f]{64}$/)
  .atLeastLength(64)
  .atMostLength(64);
