import { type } from "arktype";

// The legacy upload batch is the job stream frame; its bound lives in limits.ts.
export { MAX_FRAME_BYTES as MAX_UPLOAD_BATCH_BYTES } from "./limits";
export const HexSha256 = type("string")
  .matching(/^[0-9a-f]{64}$/)
  .atLeastLength(64)
  .atMostLength(64);
