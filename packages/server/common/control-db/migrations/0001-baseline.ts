import type { Kysely, Migration } from "kysely";
import { accountingStatements } from "./0001-baseline/accounting";
import { authStatements } from "./0001-baseline/auth";
import { groupsStatements } from "./0001-baseline/groups";
import { jobsStatements } from "./0001-baseline/jobs";
import { replyabilityStatements } from "./0001-baseline/replyability";
import { suggestionsStatements } from "./0001-baseline/suggestions";
import { tenancyStatements } from "./0001-baseline/tenancy";
import { workersStatements } from "./0001-baseline/workers";

const baselineStatements = [
  ...authStatements,
  ...tenancyStatements,
  ...groupsStatements,
  ...jobsStatements,
  ...replyabilityStatements,
  ...workersStatements,
  ...suggestionsStatements,
  ...accountingStatements,
];

export const baselineMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    for (const statement of baselineStatements) {
      await statement.execute(db);
    }
  },
};
