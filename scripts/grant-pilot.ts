import { openControlDb } from "@server/common/control-db/client";
import { createLogger } from "@server/common/platform/logger";
import { grantPilot, parseGrantArgs } from "./owner-run/grant";
import {
  describeFailure,
  resolveGrantDatabase,
} from "./owner-run/grant-database";
import { changeSpacePlan } from "./owner-run/space-plan";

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
// To change an existing Space in place (BP-06), name it instead of a person and say the plan, with `--seats` and
// `--messages` for enterprise (an operator-funded Space only; a store-funded Space follows its store subscription):
//   bun --no-env-file scripts/grant-pilot.ts --remote-env .secrets/staging/api.env --group-id <id> --plan enterprise --seats 250 --messages 7000000
// It prints one JSON line with the Space's id, plan, seats, monthly messages, members and how many are over the seats.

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
    if (target.by === "space") {
      const result = await changeSpacePlan(
        control,
        target.groupId,
        terms,
        Date.now(),
      );
      if (result.kind === "no_space") {
        console.error("no such Space, or it was deleted");
        process.exitCode = 1;
      } else if (result.kind === "store_funded") {
        console.error(
          "a store subscription funds this Space, so its plan follows the store: change it there",
        );
        process.exitCode = 1;
      } else {
        console.log(
          JSON.stringify({ event: "grant_pilot.space_plan", ...result }),
        );
      }
    } else {
      const result = await grantPilot(
        control,
        target,
        count,
        terms,
        Date.now(),
      );
      if (result.kind === "no_user") {
        console.error("no such user: has the person signed in to the app yet?");
        process.exitCode = 1;
      } else {
        console.log(
          JSON.stringify({ event: "grant_pilot.granted", ...result }),
        );
      }
    }
  } finally {
    await control.close();
  }
} catch (error) {
  console.error(`grant failed: ${describeFailure(error, secrets)}`);
  process.exitCode = 1;
}
