import { buildTestEnvironment, readDotenvKeys } from "./test-env.js";
import { selectFiles, workerCount } from "./test-selection.js";
import { runFiles } from "./test-workers.js";

const selection = process.argv[2] ?? "default";
const directory = process.cwd();
const files = await selectFiles(directory, selection);
const live = selection === "live";
const keys = live
  ? []
  : await readDotenvKeys(directory, process.env.NODE_ENV ?? "development");
const { env, removedKeys } = buildTestEnvironment(selection, process.env, keys);
if (!live) console.error(`dotenv keys removed: ${removedKeys}`);
process.exit(
  await runFiles(
    files,
    directory,
    env,
    workerCount(process.env.TELEPHONE_TEST_WORKERS),
    live,
  ),
);
