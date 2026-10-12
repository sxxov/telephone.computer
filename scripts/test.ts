import { buildTestEnvironment, readDotenvKeys } from "./test-env.js";
import { runGoTests } from "./test-go.js";
import { selectFiles, workerCount } from "./test-selection.js";
import { runFiles } from "./test-workers.js";

const selection = process.argv[2] ?? "default";
const directory = process.cwd();
const go = selection === "go";
const files = go ? [] : await selectFiles(directory, selection);
const live = selection === "live";
const keys = live
  ? []
  : await readDotenvKeys(directory, process.env.NODE_ENV ?? "development");
const { env, removedKeys } = buildTestEnvironment(selection, process.env, keys);
if (!live) console.error(`dotenv keys removed: ${removedKeys}`);
process.exit(
  go
    ? await runGoTests(directory, env)
    : await runFiles(
        files,
        directory,
        env,
        workerCount(process.env.TEST_WORKERS),
        live,
      ),
);
