import { realpathSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";

export function testTmpRoot(): string {
  return realpathSync(process.env.TEST_TMP ?? "/tmp");
}

export function makeTempDir(prefix: string): Promise<string> {
  return mkdtemp(join(testTmpRoot(), prefix));
}
