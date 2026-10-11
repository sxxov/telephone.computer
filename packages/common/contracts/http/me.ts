import { type } from "arktype";
import { OpaqueId } from "../source";

export const Me = type({
  "+": "reject",
  userId: OpaqueId,
  email: "string.email",
  emailVerified: "boolean",
});
export type Me = typeof Me.infer;
