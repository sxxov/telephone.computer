import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { listSetupProblems, parseReportArgs } from "./device-setup/report";

// Lists the setup facts that are stuck or failing on the devices of a control DB (FT-08, C131): who is
// stuck on which fact, with its reason code, counts and since, and nothing of any chat. It reads a local
// file, read-only, so run it on a copy or a snapshot of a hosted database, or on the owner-run stack's:
//   bun --no-env-file scripts/device-setup-report.ts --db <path of control.db> [--limit 200]
// Prints one JSON line per fact and a last line with the coverage (whether the list was cut at --limit).

const parsed = parseReportArgs(Bun.argv.slice(2));
if (parsed.kind === "usage") {
  console.error(parsed.message);
  process.exit(2);
}
const { db, limit } = parsed.args;
if (!existsSync(db)) {
  console.error(`no control database at ${db}`);
  process.exit(1);
}
const control = new Database(db, { readonly: true });
try {
  control.run("PRAGMA busy_timeout = 10000");
  const report = listSetupProblems(control, limit);
  for (const problem of report.problems)
    console.log(
      JSON.stringify({
        event: "device_setup.problem",
        deviceId: problem.deviceId,
        userId: problem.userId,
        network: problem.network,
        reportedAt: problem.reportedAt,
        ...problem.fact,
      }),
    );
  console.log(
    JSON.stringify({
      event: "device_setup.report",
      listed: report.problems.length,
      truncated: report.truncated,
      unreadable: report.unreadable,
    }),
  );
} finally {
  control.close();
}
