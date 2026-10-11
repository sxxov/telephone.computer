import { type } from "arktype";

export const ChatKey = type("string")
  .atMostLength(64)
  .matching(/^[0-9a-f]{64}$/);

export type ChatKey = typeof ChatKey.infer;
