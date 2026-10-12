import { loadEnv } from "@server/common/platform/env";
import { type } from "arktype";

const Env = type({
  TURSO_ORGANIZATION: "string > 0",
  TURSO_GROUP: "string > 0",
  TURSO_GROUP_API_TOKEN: "string > 0",
});

export type RemoteEnv = typeof Env.infer;

export function readRemoteEnv(
  source: r<Record<string, string | undefined>> = process.env,
): RemoteEnv {
  return loadEnv(Env, {
    TURSO_ORGANIZATION: source.TURSO_ORGANIZATION,
    TURSO_GROUP: source.TURSO_GROUP,
    TURSO_GROUP_API_TOKEN: source.TURSO_GROUP_API_TOKEN,
  });
}
