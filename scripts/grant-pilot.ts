import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { grantPilot, parseGrantArgs } from "./owner-run/grant";

// Gives a person who has signed in operator-granted pilot grants, so the app can create Spaces while real
// billing is unavailable (plan064 UI-10 part 2). Run it against the owner-run stack's control DB (the API may
// be running; the write waits for its locks):
//   bun --no-env-file scripts/grant-pilot.ts --root <stack root> (--email <address> | --user-id <id>) [--count 1]
// The person must have signed in once, which creates their user. Prints one JSON line with the user id and
// how many grants are unused; never prints the email.

const parsed = parseGrantArgs(Bun.argv.slice(2));
if (parsed.kind === "usage") {
  console.error(parsed.message);
  process.exit(2);
}
const { root, target, count } = parsed.args;
const controlPath = join(root, "control.db");
if (!existsSync(controlPath)) {
  console.error(
    `no control database at ${controlPath}; is --root the stack's root?`,
  );
  process.exit(1);
}
const control = new Database(controlPath);
try {
  control.run("PRAGMA busy_timeout = 10000");
  const result = grantPilot(control, target, count, Date.now());
  if (result.kind === "no_user") {
    console.error("no such user: has the person signed in to the app yet?");
    process.exit(1);
  }
  console.log(JSON.stringify({ event: "grant_pilot.granted", ...result }));
} finally {
  control.close();
}
