import { expect, test } from "bun:test";
import {
  tieEnd,
  tieEndChars,
  tieLines,
  tieNumbers,
  tieVerdict,
  orphaned,
  balanceWidth,
  evener,
  tieWords,
} from "../../../packages/client/messenger/src/lib/tie";

const TIED = " ";

test("a link's words are tied with no-break spaces, so it never breaks across two lines", () => {
  expect(tieWords("Terms of Service")).toBe(`Terms${TIED}of${TIED}Service`);
  expect(tieWords("Privacy")).toBe("Privacy");
  expect(tieWords("")).toBe("");
});

test("a text's last two words are tied, so a wrapped line never ends on one word alone", () => {
  expect(tieEnd("Only memories are kept, never your messages")).toBe(
    `Only memories are kept, never your${TIED}messages`,
  );
  // One word, or none, has nothing to tie to.
  expect(tieEnd("Done")).toBe("Done");
  expect(tieEnd("")).toBe("");
  // Only the last pair is tied: the line may still break everywhere else.
  expect(tieEnd("a b c").split(" ")).toEqual(["a", `b${TIED}c`]);
});

test("a row's supporting text keeps the last words of each line together: three of a long line, two of a short one (AD0-66, AD3-3)", () => {
  expect(tieLines("21 of 5,000,000 messages this month")).toBe(
    `21 of 5,000,000 messages${TIED}this${TIED}month`,
  );
  // A number and its unit of measure are one word to the tail's tie, so no chain forms that cannot part.
  expect(tieLines("Uses 20 MB of storage")).toBe(
    `Uses 20${TIED}MB of${TIED}storage`,
  );
  expect(tieLines("one two three four five six seven eight")).toBe(
    `one two three four five six${TIED}seven${TIED}eight`,
  );
  expect(tieLines("Last active 12h ago")).toBe(`Last active 12h${TIED}ago`);
  expect(tieLines("1 of 100 seats used\nRenews Nov 3")).toBe(
    `1 of 100 seats${TIED}used\nRenews Nov${TIED}3`,
  );
  // Fewer than three words have nothing to tie.
  expect(tieLines("Owner")).toBe("Owner");
  expect(tieLines("Not synced")).toBe("Not synced");
});

test("a number is tied to the unit of measure after it, and to no word that only counts things (AD5-8)", () => {
  expect(tieNumbers("the 48 dp field")).toBe(`the 48${TIED}dp field`);
  expect(tieNumbers("at 5:05 AM")).toBe(`at 5:05${TIED}AM`);
  expect(tieNumbers("20 MB, 3 days and 45 min")).toBe(
    `20${TIED}MB, 3${TIED}days and 45${TIED}min`,
  );
  // A noun that counts is no unit: "10,000 / messages for your chat history" parts as the line does.
  expect(tieNumbers("a gift of 10,000 messages for you")).toBe(
    "a gift of 10,000 messages for you",
  );
  expect(tieNumbers("3 of 5 chats, 5 to 10 seats")).toBe(
    "3 of 5 chats, 5 to 10 seats",
  );
  // A number with nothing after it, or a word with no number before it, is left as it is.
  expect(tieNumbers("Renews Nov 3")).toBe("Renews Nov 3");
  expect(tieNumbers("Plan B or C")).toBe("Plan B or C");
  // The text's end ties its numbers too, and a unit already tied is not tied again.
  expect(tieEnd("Sent 10 dp")).toBe(`Sent 10${TIED}dp`);
  expect(tieEnd(`Sent 10${TIED}dp`)).toBe(`Sent 10${TIED}dp`);
});

test("a tied last pair is kept while the lines the platform set show it whole and the line before it is not left short; a word alone on the last line is told (AD5-3)", () => {
  const pair = `mesyuarat${TIED}esok?`;
  const short = `prepare${TIED}suggestions.`;
  const line = (text: string, width: number) => ({ text, width });
  // One line: nothing wrapped, nothing to tie.
  expect(tieVerdict([line("Done soon", 90)], `Done${TIED}soon`)).toBe("kept");
  // The pair alone on the last line, the line before it close to the widest: kept.
  expect(
    tieVerdict(
      [line("Jom makan tengah", 125), line("hari lepas", 80), line(pair, 120)],
      pair,
    ),
  ).toBe("kept");
  // The pair moved down and left a short line before it: "Could not / prepare suggestions.".
  expect(tieVerdict([line("Could not", 70), line(short, 150)], short)).toBe(
    "short",
  );
  // The platform reports the no-break space as a plain one: read alike.
  expect(
    tieVerdict(
      [line("Jom makan tengah hari", 200), line("lepas mesyuarat esok?", 150)],
      pair,
    ),
  ).toBe("kept");
  // The pair broke across two lines, as it does when it cannot fit at all.
  expect(
    tieVerdict(
      [line("Jom makan", 90), line("mesyuarat", 90), line("esok?", 45)],
      pair,
    ),
  ).toBe("broken");
  // Other words share the pair's line: nothing is alone, kept.
  expect(
    tieVerdict(
      [line("Jom makan tengah", 150), line(`hari lepas ${pair}`, 160)],
      pair,
    ),
  ).toBe("kept");
  // A last line of one word is an orphan; a wrapped text with two words on it, or one line, is not.
  expect(orphaned([line("Jom makan tengah", 125), line("esok?", 40)])).toBe(
    true,
  );
  expect(orphaned([line("Jom makan", 80), line("tengah hari", 90)])).toBe(
    false,
  );
  expect(orphaned([line("esok?", 40)])).toBe(false);
  // A last word that is most of a line is no runt: "Could not prepare / suggestions.".
  expect(
    orphaned([line("Could not prepare", 232), line("suggestions.", 164)]),
  ).toBe(false);
});

test("a message ending in Chinese has its last three characters joined, so no character is alone on the last line", () => {
  const joiner = "\u2060";
  expect(tieEndChars("明天的会议几点开始?")).toBe(
    `明天的会议几点${["开", "始", "?"].join(joiner)}`,
  );
  // Without the mark the last three letters are joined.
  expect(tieEndChars("明天的会议几点开始")).toBe(
    `明天的会议几${["点", "开", "始"].join(joiner)}`,
  );
});

test("words that do not end in Chinese, or are too short to wrap, are left as they are", () => {
  expect(tieEndChars("See you at 8, and bring the cake")).toBe(
    "See you at 8, and bring the cake",
  );
  expect(tieEndChars("好的")).toBe("好的");
  expect(tieEndChars("")).toBe("");
});

test("a text whose lines are uneven is offered a narrower width, and the narrower set is kept only if it is the better (AD5-3)", () => {
  const line = (text: string, width: number) => ({ text, width });
  const uneven = [
    line("Jom makan tengah", 215),
    line("hari lepas", 108),
    line("mesyuarat esok?", 190),
  ];
  // Even already, or too few lines to have a middle one: nothing to try.
  expect(
    balanceWidth([line("a", 100), line("b", 90), line("c", 40)]),
  ).toBeNull();
  expect(balanceWidth([line("a", 215), line("b", 80)])).toBeNull();
  // An even share of the lines with room for a word, narrower than the widest.
  expect(balanceWidth(uneven)).toBe(Math.ceil(((215 + 108 + 190) / 3) * 1.12));
  // Kept: no more lines, no shorter one before the last, no new orphan.
  const better = [
    line("Jom makan", 135),
    line("tengah hari lepas", 191),
    line("mesyuarat esok?", 190),
  ];
  expect(evener(uneven, better)).toBe(true);
  expect(evener(uneven, [...better, line("d", 50)])).toBe(false);
  expect(evener(uneven, [line("a", 100), line("b", 191), line("c", 190)])).toBe(
    false,
  );
  expect(
    evener(uneven, [
      line("a", 135),
      line("b mesyuarat", 191),
      line("esok?", 60),
    ]),
  ).toBe(false);
});
