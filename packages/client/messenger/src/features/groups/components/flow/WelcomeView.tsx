import { FlowPage, IconList, type IconListProps } from "../../../../ui";
import { SpaceIllustration } from "./SpaceIllustration";

/** What a Space gives, in the order the welcome lists it. */
const BENEFITS: IconListProps["items"] = [
  { icon: "people", text: "Share memories with family or teammates" },
  {
    icon: "memory",
    text: "Better reply suggestions from what your Space knows",
  },
  { icon: "lock", text: "Only memories are kept, never your messages" },
];

export type WelcomeViewProps = {
  onClose: () => void;
  onContinue: () => void;
};

/**
 * Step 0, "Create a Space": what a Space is, before the four steps that make
 * one. The bar's close leaves the flow; the subtitle every flow start has
 * (AD0-90), the picture, then the three benefits with their glyphs at the
 * hero role (R3-40), and Continue.
 */
export function WelcomeView(props: r<WelcomeViewProps>) {
  return (
    <FlowPage
      title="Create a Space"
      subtitle="Four short steps: choose chats, name it, invite people and pick a plan."
      illustration={<SpaceIllustration />}
      close={props.onClose}
      action={{ primary: { label: "Continue", onPress: props.onContinue } }}
    >
      <IconList items={BENEFITS} size="hero" />
    </FlowPage>
  );
}
