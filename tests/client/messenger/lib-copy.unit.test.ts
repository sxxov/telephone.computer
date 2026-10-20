import { expect, test } from "bun:test";
import {
  CHAT_APP_UNREACHABLE,
  SESSION_ENDED,
  SOMETHING_WENT_WRONG,
  SPACE_SERVICE_BUSY,
  TRY_AGAIN,
  couldNotRead,
  couldNotReach,
  notOnThisPhone,
  reading,
  showMore,
  updateTheApp,
} from "../../../packages/client/messenger/src/lib/copy";

test("the sentences several features say alike are said once, in one wording", () => {
  expect(TRY_AGAIN).toBe("Try again");
  expect(SESSION_ENDED).toBe("Your session ended. Sign in again.");
  expect(CHAT_APP_UNREACHABLE).toBe(
    "The chat app isn't reachable right now. Try again in a moment.",
  );
  expect(SOMETHING_WENT_WRONG).toBe("Something went wrong. Try again.");
  expect(SPACE_SERVICE_BUSY).toBe(
    "The Space service is busy. Try again shortly.",
  );
});

test("a sentence about a named thing puts the name where the wording needs it", () => {
  expect(couldNotReach("your account")).toBe(
    "Could not reach your account. Try again.",
  );
  expect(updateTheApp("use Spaces")).toBe("Update the app to use Spaces.");
  expect(reading("members")).toBe("Reading members…");
  expect(couldNotRead("the members")).toBe("Could not read the members.");
  expect(showMore("devices")).toBe("Show more devices");
  expect(notOnThisPhone("chat")).toBe("This chat is not on this phone.");
  expect(notOnThisPhone("message")).toBe("This message is not on this phone.");
});
