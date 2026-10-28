import { expect, test } from "bun:test";
import {
  clauseWidth,
  type ModelWord,
} from "../../../packages/client/messenger/src/lib/tieClause";

/** The model's words of a text: each as wide as its letters times ten, a space ten. */
function words(text: string): readonly ModelWord[] {
  return text.split(" ").map((word) => ({
    text: word,
    size: word.length * 10,
    gap: 10,
  }));
}

const ROOM = 1.03;

test("a two-line text breaks after a sentence's end when that is within 15 % of the narrowest balance, at the width that makes the platform break there", () => {
  // "Could not read chat." is 200 wide, "Try again later." 160: set a little wider than 200, "Try" does not fit after the first line.
  const sentence = words("Could not read chat. Try again later.");
  expect(clauseWidth(sentence, 190, ROOM)).toBe(Math.ceil(200 * ROOM));
  // Over the room (the narrowest balance is 170, 15 % over it is 195): the balance stands.
  expect(clauseWidth(sentence, 170, ROOM)).toBeNull();
});

test("a break after a comma or a colon counts as a clause end too, and the narrowest such width wins", () => {
  const comma = words("Could not read this chat, try later.");
  expect(clauseWidth(comma, 230, ROOM)).toBe(Math.ceil(250 * ROOM));
  const colon = words("Sent to Mei and her team: she will see it");
  expect(clauseWidth(colon, 230, ROOM)).toBe(Math.ceil(250 * ROOM));
  // Two clause ends (the comma after "chat" and the full stop after "again"): the narrower width is offered.
  const both = words("Could not read chat, try again. Later.");
  expect(clauseWidth(both, 230, ROOM)).toBe(Math.ceil(200 * ROOM));
});

test("no width is offered when the first line, set that wide, would take the next word", () => {
  // "Ok." is 30 wide and "Then try later" 140: at 145 the first line also holds "Then".
  expect(clauseWidth(words("Ok. Then try later"), 140, ROOM)).toBeNull();
});

test("a text with no clause end has no such width", () => {
  expect(
    clauseWidth(words("Could not read this chat right now"), 200, ROOM),
  ).toBeNull();
});
