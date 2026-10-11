import { createTursoPlatform } from "@server/api/adapters/turso-platform";
import { createLogger } from "@server/common/platform/logger";
import { createManualClock } from "./clock";
import { makeFakeTursoPlatform } from "./turso-platform-fake";

export const FAKE_TURSO_CONFIG = {
  organization: "synthetic-org",
  group: "synthetic-group",
  managementToken: "synthetic-management-token",
} as const;

export function makeTursoPlatformFixture() {
  const fake = makeFakeTursoPlatform();
  const clock = createManualClock(100_000);
  const lines: string[] = [];
  const logger = createLogger({
    service: "test",
    strict: true,
    sink: (line: string) => {
      lines.push(line);
    },
  });
  const platform = createTursoPlatform(
    fake.url,
    FAKE_TURSO_CONFIG,
    (request) => fetch(request),
    clock,
    { requestTimeoutMs: 1000, tokenTtlMinutes: 2 },
    logger,
  );
  return { fake, clock, logger, lines, platform, cleanup: fake.cleanup };
}
