import { Bubble, Sparkle, type BubbleView } from "../../index";
import { Variant, Variants } from "../Demo";
import { LateSparkleVariant } from "./lateSparkle";
import { OnConversation, OUT, view, words } from "./conversation";

/** The Bubble page: every state of a bubble in the conversation's tone, and the late memory first. */
const BUBBLES: readonly { name: string; view: BubbleView; sparkle?: number }[] =
  [
    { name: "Incoming: raised, lighter than the page", view: view({}) },
    {
      name: "A short message with a memory: the sparkle stands in the corner over the time's column, above the time",
      view: view({ text: "Okay" }),
      sparkle: 1,
    },
    {
      name: "A long message with two memories: the same corner, and the words keep the lines they have without them (V9)",
      view: view({
        text: "Can someone pick up Ah Ma from the clinic at 11? I am stuck in a meeting until twelve, sorry",
      }),
      sparkle: 2,
    },
    {
      name: "In a group, with its name, a quote and two memories",
      view: view({
        name: { text: "Wei Jie", note: null },
        quote: { kind: "quote", sender: "Mum", text: "Who can pick up Ah Ma?" },
        text: "Can someone pick up Ah Ma from the clinic at 11?",
      }),
      sparkle: 2,
    },
    {
      name: "A reply whose quoted message is still being read: two placeholder lines in the quote's own box",
      view: view({
        name: { text: "Wei Jie", note: null },
        quote: { kind: "pending" },
        text: "Can someone pick up Ah Ma from the clinic at 11?",
      }),
    },
    {
      name: "The person's own, on its way: a quiet clock",
      view: view({
        mine: true,
        corners: OUT,
        text: "On my way",
        status: "sending",
      }),
    },
    {
      name: "The person's own, sent: one quiet tick",
      view: view({
        mine: true,
        corners: OUT,
        text: "On my way",
        status: "sent",
      }),
    },
    {
      name: "The person's own, delivered: two quiet ticks",
      view: view({
        mine: true,
        corners: OUT,
        text: "On my way",
        status: "delivered",
      }),
    },
    {
      name: "The person's own, read: two ticks at the bubble text's full strength",
      view: view({
        mine: true,
        corners: OUT,
        text: "On my way",
        status: "read",
      }),
    },
    {
      name: "Removed: the notice, in the secondary label with the removed mark",
      view: view({ removed: true, text: "This message was deleted" }),
    },
    {
      name: "The person's own, removed",
      view: view({
        mine: true,
        corners: OUT,
        removed: true,
        text: "You deleted this message",
      }),
    },
  ];

export function BubblePage() {
  return (
    <OnConversation>
      <Variants>
        <LateSparkleVariant
          view={view({ text: "Okay" })}
          words={words("Okay", "default")}
        />
        {BUBBLES.map((sample) => (
          <Variant key={sample.name} name={sample.name}>
            <Bubble
              view={sample.view}
              words={words(
                sample.view.text ?? "",
                sample.view.mine ? "onMine" : "default",
              )}
              media={null}
              sparkle={
                sample.sparkle === undefined ? null : (
                  <Sparkle count={sample.sparkle} tone="tint" />
                )
              }
            />
          </Variant>
        ))}
      </Variants>
    </OnConversation>
  );
}
