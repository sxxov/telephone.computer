import { CONVERSATION } from "../../../packages/client/messenger/src/ui/theme/conversation";
import { expect, test } from "bun:test";
import {
  draw,
  env,
  load,
  nodes,
  styleOf,
  text,
  useThemeKind,
} from "./ui.support";

const QuoteBox = await load("domain/conversation/BubbleParts.tsx", "QuoteBox");
const RepliedQuote = await load(
  "domain/conversation/RepliedQuote.tsx",
  "RepliedQuote",
);

// A reply's quote that is still being read from the phone, and the real reply whose sender is still being read (V20, C146):
// placeholders in the full quote's own geometry, so nothing in the bubble changes height when the words arrive.

/** The placeholder lines a tree draws: the skeleton's boxes, each a line of the style's height. */
const lines = (tree: unknown, height: number) =>
  nodes(tree, "View").filter(
    (node) =>
      styleOf(node).height === height && styleOf(node).width !== undefined,
  );

test("a quote whose message is still being read is two placeholder lines in the quote's own frame, the height of the full quote's two lines, and no words", () => {
  useThemeKind("ios-glass");
  const caption = env.theme.textStyle.caption.rn.lineHeight;
  const pending = draw(QuoteBox, { quote: { kind: "pending" } });
  expect(text(pending)).toBe("");
  const [name, words] = lines(pending, caption);
  // The sender's placeholder is a typical name's width, the words' line the box's width.
  expect(styleOf(name!).width).toBe(92);
  expect(styleOf(words!).width).toBe("92%");
  expect(lines(pending, caption)).toHaveLength(2);
  // The same frame as the full quote: its bar and its fill step.
  const full = draw(QuoteBox, {
    quote: { kind: "quote", sender: "Mum", text: "Who can pick up Ah Ma?" },
  });
  const frame = (tree: unknown) =>
    nodes(tree, "View")
      .slice(0, 3)
      .map((node) => styleOf(node));
  expect(frame(pending)).toEqual(frame(full));
  // The full quote is the sender's line and the words' line: two lines, as the placeholder.
  expect(nodes(full, "Text")).toHaveLength(2);
  // One the phone does not have is final: one line, "an earlier message".
  expect(text(draw(QuoteBox, { quote: { kind: "earlier" } }))).toBe(
    "Reply to an earlier message",
  );
});

test("the real reply's whole label is one placeholder line while its sender's profile is being read, and cross-fades in place to the finished label; the quote stays (V20)", () => {
  useThemeKind("ios-glass");
  const waiting = draw(RepliedQuote, { name: null, text: "On it" });
  // No word of the label until the name is known, so its words never reflow when it lands.
  expect(text(waiting)).toBe("On it");
  const supporting = env.theme.textStyle.supporting.rn.lineHeight;
  expect(lines(waiting, supporting)).toHaveLength(1);
  expect(styleOf(lines(waiting, supporting)[0]!).width).toBe(
    CONVERSATION.bubble.repliedPending,
  );
  expect(text(draw(RepliedQuote, { name: "Daniel", text: "On it" }))).toBe(
    "Daniel already repliedOn it",
  );
});
