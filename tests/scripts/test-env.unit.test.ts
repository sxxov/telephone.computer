import { expect, test } from "bun:test";
import { buildTestEnvironment } from "../../scripts/test-env.js";

const inherited = {
  TELEPHONE_ENV_CANARY: "fabricated",
  PATH: "/fabricated/bin",
  HOME: "/fabricated/home",
  TELEPHONE_TEST_TMP: "/fabricated/tmp",
  TELEPHONE_GO_BIN: "/fabricated/go",
  GOFLAGS: "-mod=readonly",
  GOPATH: "/fabricated/gopath",
  GOCACHE: "/fabricated/go-cache",
  GOMODCACHE: "/fabricated/modules",
  GOTOOLCHAIN: "local",
  GOPROXY: "off",
};

test.each(["unit", "db", "e2e", "scenario"])(
  "%s child environment drops dotenv keys and preserves unrelated tool settings",
  (tier: string) => {
    const { TELEPHONE_ENV_CANARY, ...unrelated } = inherited;
    const result = buildTestEnvironment(tier, inherited, [
      "TELEPHONE_ENV_CANARY",
      "TELEPHONE_ENV_CANARY",
      "ABSENT_FABRICATED_KEY",
    ]);
    expect(result.env).toEqual(unrelated);
    expect(result.removedKeys).toBe(1);
    expect(inherited.TELEPHONE_ENV_CANARY).toBe(TELEPHONE_ENV_CANARY);
  },
);

test("live child environment preserves dotenv keys and enables live tests", () => {
  const liveInherited = { ...inherited, TELEPHONE_LIVE_TESTS: "0" };
  const result = buildTestEnvironment("live", liveInherited, [
    "TELEPHONE_ENV_CANARY",
  ]);
  expect(result.env).toEqual({ ...inherited, TELEPHONE_LIVE_TESTS: "1" });
  expect(result.removedKeys).toBe(0);
  expect(liveInherited.TELEPHONE_LIVE_TESTS).toBe("0");
});
