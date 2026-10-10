import { describe } from "bun:test";

export function describeLive(
  name: string,
  requiredEnv: r<readonly string[]>,
  fn: r<() => void>,
): void {
  const enabled =
    process.env.TELEPHONE_LIVE_TESTS === "1" &&
    requiredEnv.every((key: string) => Boolean(process.env[key]));
  (enabled ? describe : describe.skip)(name, fn);
}
