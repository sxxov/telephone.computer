import { expect, test } from "bun:test";
import { CreationTimeout } from "../../../packages/client/messenger/src/features/groups/creation";
import {
  errorText,
  spaceResultText,
} from "../../../packages/client/messenger/src/features/groups/text";

test("a creation that went past its budget says why, and that nothing is repeated", () => {
  const text = errorText(new CreationTimeout());
  expect(text).toContain("taking longer");
  expect(text).toContain("try again");
  expect(text).toContain("nothing is repeated");
});

test("a creation refused before anything was made says what to do, for each refusal", () => {
  for (const outcome of [
    "unknown_chat",
    "device_revoked",
    "session_bound_to_other_device",
  ] as const)
    expect(spaceResultText({ kind: "create_failed", outcome })).not.toBe("");
});
