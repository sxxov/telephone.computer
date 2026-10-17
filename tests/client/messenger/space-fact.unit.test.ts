import { expect, test } from "bun:test";
import { spaceFact } from "../../../packages/client/messenger/src/features/sync/space-fact";

// The checklist's "Space active" fact, from the account's usable Spaces (C131).

const space = (status: "active" | "provisioning") => ({ status });

test("an active Space makes the fact done, with the Spaces counted, whatever else is being set up", () => {
  expect(spaceFact([space("provisioning"), space("active")], false)).toEqual({
    fact: "space_active",
    state: "done",
    code: null,
    counts: [{ name: "spaces", value: 1 }],
  });
});

test("a Space still being set up is working", () => {
  expect(spaceFact([space("provisioning")], false)).toMatchObject({
    state: "working",
    code: "space_provisioning",
  });
});

test("no Space is the person's to fix only once the whole list was read", () => {
  expect(spaceFact([], true)).toMatchObject({
    state: "needs_user",
    code: "create_space",
  });
  expect(spaceFact([], false)).toBeNull();
});
