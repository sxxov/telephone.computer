import { type } from "arktype";
import { BODY_LIMIT_BYTES } from "./limits";

export const AppVersion = type("string").narrow(
  (value: string) =>
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value)?.[0] === value &&
    value.split(".").every((part) => Number.isSafeInteger(Number(part))),
);

const Port = type("string.numeric.parse").narrow(
  (value: number) => Number.isInteger(value) && value >= 0 && value <= 65535,
);
const PositiveInteger = type("string.numeric.parse").narrow(
  (value: number) => Number.isSafeInteger(value) && value > 0,
);

export const Env = type({
  PORT: Port,
  PRIVATE_PORT: Port,
  PRIVATE_HOST: type("string > 0").default("127.0.0.1"),
  MIN_APP_VERSION: AppVersion,
  BODY_LIMIT_BYTES: PositiveInteger.default(String(BODY_LIMIT_BYTES)),
  SHUTDOWN_GRACE_MS: PositiveInteger,
  CONTROL_DB_URL: type("string > 0"),
  "CONTROL_DB_AUTH_TOKEN?": "string",
});
export type Env = typeof Env.infer;
