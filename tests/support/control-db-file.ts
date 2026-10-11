import { rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { makeTempDir } from "./tmp";

export async function makeControlDbFile() {
  const directory = await makeTempDir("telephone-computer-control-db-");
  return {
    url: pathToFileURL(join(directory, "control.db")).href,
    cleanup: () => rm(directory, { recursive: true, force: true }),
  };
}
