import { expect, test } from "bun:test";
import {
  deleteGroup,
  GroupSessionError,
} from "../../../packages/client/messenger/src/features/groups/requests";
import {
  deleteQuestion,
  deleteText,
} from "../../../packages/client/messenger/src/features/groups/text";
import { ORIGIN, scriptedClient } from "./api.support";

function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

test("deleting a paid group sends one DELETE and reads each answer", async () => {
  const answers = [
    json({ kind: "deleted" }),
    json({ kind: "existing" }),
    json({ kind: "not_authorized" }, 403),
  ];
  const { client, sent } = scriptedClient(() => answers.shift()!);
  const kinds: Awaited<ReturnType<typeof deleteGroup>>[] = [];
  for (let index = 0; index < 3; index++)
    kinds.push(await deleteGroup(client, "group/1"));
  expect(kinds).toEqual(["deleted", "existing", "not_authorized"]);
  expect(sent).toEqual(
    Array.from({ length: 3 }, () => ({
      url: `${ORIGIN}/v2/groups/group%2F1`,
      method: "DELETE",
      body: undefined,
    })),
  );
  expect(kinds.map(deleteText)).toEqual([
    "",
    "",
    "Only the group's owner can delete it.",
  ]);
  const signedOut = scriptedClient(() =>
    json({ kind: "unauthenticated" }, 401),
  );
  expect(
    await deleteGroup(signedOut.client, "group-1").catch(
      (error: unknown) => error,
    ),
  ).toBeInstanceOf(GroupSessionError);
});

test("the owner is asked before deleting, and told members keep their own memories", () => {
  expect(deleteQuestion("Family")).toBe(
    "Delete “Family” for every member? They lose its shared memories and suggestions. Everyone's own memories stay.",
  );
});
