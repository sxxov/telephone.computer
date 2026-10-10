import { createReadStream, existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

export async function readDotenvKeys(
  directory: string,
  nodeEnv: string,
): Promise<string[]> {
  const keys = new Set<string>();
  for (const name of [
    ".env",
    ".env.local",
    `.env.${nodeEnv}`,
    `.env.${nodeEnv}.local`,
  ]) {
    const path = join(directory, name);
    if (!existsSync(path)) continue;
    const lines = createInterface({
      input: createReadStream(path),
      crlfDelay: Infinity,
    });
    let quote: string | undefined;
    for await (const line of lines) {
      let offset = 0;
      if (quote === undefined) {
        const assignment = /^\s*(?:export\s+)?([A-Za-z0-9_.-]+)\s*=/.exec(line);
        if (assignment === null) continue;
        const key = assignment[1];
        if (key === undefined) throw new Error("Missing dotenv assignment key");
        keys.add(key);
        offset = assignment[0].length;
        while (/\s/.test(line.charAt(offset))) offset += 1;
        const first = line.charAt(offset);
        if (!["'", '"', "`"].includes(first)) continue;
        quote = first;
        offset += 1;
      }
      // Retain only delimiter state, so lines inside a value cannot become keys.
      for (; offset < line.length; offset += 1) {
        const character = line.charAt(offset);
        if (character === "\\") {
          offset += 1;
          continue;
        }
        if (character === quote) {
          quote = undefined;
          break;
        }
      }
    }
  }
  return [...keys];
}

export function buildTestEnvironment(
  tier: string,
  inherited: r<NodeJS.ProcessEnv>,
  dotenvKeys: r<readonly string[]>,
): { env: NodeJS.ProcessEnv; removedKeys: number } {
  const env = { ...inherited };
  if (tier === "live") {
    env.TELEPHONE_LIVE_TESTS = "1";
    return { env, removedKeys: 0 };
  }
  let removedKeys = 0;
  for (const key of dotenvKeys) {
    if (Object.hasOwn(env, key)) {
      delete env[key];
      removedKeys += 1;
    }
  }
  return { env, removedKeys };
}
