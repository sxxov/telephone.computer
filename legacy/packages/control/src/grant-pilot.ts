import { openControlDatabase } from "../../storage/src/control.js";
import { issuePilotCreationGrant } from "./pilot-grants.js";

const [userId, grantId, extra] = process.argv.slice(2);
if (!userId || !grantId || extra !== undefined) {
  throw new Error(
    "Usage: bun legacy/packages/control/src/grant-pilot.ts USER_ID GRANT_ID",
  );
}
const controlUrl = process.env.CONTROL_DATABASE_URL;
const controlToken = process.env.CONTROL_DATABASE_AUTH_TOKEN;
if (!controlUrl || !controlToken) {
  throw new Error("Pilot-grant operator configuration is incomplete");
}
let parsed: URL;
try {
  parsed = new URL(controlUrl);
} catch {
  throw new Error("Invalid remote control database URL");
}
if (
  parsed.protocol !== "libsql:" ||
  parsed.hostname === "" ||
  parsed.username !== "" ||
  parsed.password !== "" ||
  parsed.search !== "" ||
  parsed.hash !== ""
) {
  throw new Error("Invalid remote control database URL");
}

const controlDb = await openControlDatabase(controlUrl, controlToken);
try {
  const result = await issuePilotCreationGrant(controlDb, userId, grantId);
  console.log(result.kind);
  if (result.kind !== "issued" && result.kind !== "existing") {
    process.exitCode = 1;
  }
} catch {
  throw new Error("Pilot grant stopped without verified result");
} finally {
  await controlDb.destroy();
}
