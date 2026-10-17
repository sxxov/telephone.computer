import { openControlDb } from "@server/common/control-db/client";
import { createLogger } from "@server/common/platform/logger";
import { grantPilot, parseGrantArgs } from "./owner-run/grant";
import {
  describeFailure,
  resolveGrantDatabase,
} from "./owner-run/grant-database";

// Gives a person who has signed in operator-granted pilot grants, so the app can create Spaces while real
// billing is unavailable (plan064 UI-10 part 2). Run it against the owner-run stack's control DB (the API may
// be running; the write waits for its locks):
//   bun --no-env-file scripts/grant-pilot.ts --root <stack root> (--email <address> | --user-id <id>) [--count 1] [--plan company]
// or against the staging control DB (C133), with the credentials of its api.env:
//   bun --no-env-file scripts/grant-pilot.ts --remote-env .secrets/staging/api.env --email <address>
// The person must have signed in once, which creates their user. A grant carries a plan (BP-01, C134): personal, team
// or company, which give the catalogue's seats and monthly messages, or enterprise with `--seats` and `--messages`.
// Prints one JSON line with the user id, the plan and how many grants are unused; never prints the email, the
// database's address or its token.

const parsed = parseGrantArgs(Bun.argv.slice(2));
if (parsed.kind === "usage") {
  console.error(parsed.message);
  process.exit(2);
}
const { database, target, count, terms } = parsed.args;
const resolved = resolveGrantDatabase(database);
if (resolved.kind === "invalid") {
  console.error(resolved.message);
  process.exit(1);
}
const { secrets, ...options } = resolved.connection;
try {
  const control = await openControlDb({
    ...options,
    logger: createLogger({
      service: "grant-pilot",
      sink: (line: string) => {
        process.stderr.write(line);
      },
    }),
  });
  try {
    const result = await grantPilot(control, target, count, terms, Date.now());
    if (result.kind === "no_user") {
      console.error("no such user: has the person signed in to the app yet?");
      process.exitCode = 1;
    } else {
      console.log(JSON.stringify({ event: "grant_pilot.granted", ...result }));
    }
  } finally {
    await control.close();
  }
} catch (error) {
  console.error(`grant failed: ${describeFailure(error, secrets)}`);
  process.exitCode = 1;
}
