import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  INVITE_TITLE,
  SPACE_TITLE,
} from "../../../packages/client/messenger/src/features/groups/text";

// The Space's pages carry fixed words in their bars, never the Space's own
// name (DR-17, `e3d058ef` and `4d5ef060`): the name is what its owner typed,
// and iOS shows the Space screen's title in the invite page's back button. The
// screens' hooks need the app's runtime, so their bar options are read from
// their source.

const screen = (name: string) =>
  readFileSync(
    new URL(
      `../../../packages/client/messenger/src/features/groups/screens/${name}.tsx`,
      import.meta.url,
    ),
    "utf8",
  );

test("the Space screen's bar reads Space, and its invite page's Invite people", () => {
  expect(SPACE_TITLE).toBe("Space");
  expect(INVITE_TITLE).toBe("Invite people");
  const space = screen("SpaceScreen");
  // The title is the page's header's (the kit's FormScreen sets the bar from it).
  expect(space).toContain("title: SPACE_TITLE");
  expect(space).not.toMatch(/title: group\.name/u);
  expect(screen("SpaceInviteScreen")).toContain("title: INVITE_TITLE");
});
