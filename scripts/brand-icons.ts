import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { brandFiles, brandSources } from "./brand-art.js";

const repository = fileURLToPath(new URL("../", import.meta.url));

// Regenerates the app icons, the splash image and the Logo's artwork module
// from the owner's mark.svg and lockup.svg: `bun run brand:icons`.
if (import.meta.main) {
  const files = await brandFiles({
    mark: await readFile(join(repository, brandSources.mark), "utf8"),
    lockup: await readFile(join(repository, brandSources.lockup), "utf8"),
  });
  for (const file of files)
    await writeFile(join(repository, file.path), file.content);
  console.log(`Brand: ${files.length} files generated`);
}
