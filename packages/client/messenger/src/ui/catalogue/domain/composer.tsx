import { useState } from "react";
import {
  Callout,
  Composer,
  type CalloutProps,
  type ComposerProps,
} from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";

/** What the chat takes: a photo, a file, the person's place. */
const ATTACH: NonNullable<ComposerProps["attach"]> = {
  label: "Attach",
  items: [
    { key: "photo", label: "Photo", icon: "photo" },
    { key: "file", label: "File", icon: "document" },
    { key: "location", label: "Location", icon: "location" },
  ],
  onSelect: NOTHING,
};

const REFINE: NonNullable<ComposerProps["refine"]> = {
  label: "Refine with a prompt",
  onPress: NOTHING,
};

/** The pieces every variant shares; a variant sets what differs. */
const BASE: ComposerProps = {
  text: "",
  onChange: NOTHING,
  placeholder: "Message",
  canSend: false,
  onSend: NOTHING,
  sendLabel: "Send",
};

/** The Attach button and the refine glyph, which a variant may do without. */
const BUTTONS = { attach: ATTACH, refine: REFINE } as const;

/** The reply's strip as the conversation gives it: a stand-in of the same shape, not the strip itself. */
const STRIP: CalloutProps = {
  icon: "reply",
  body: "Replying to Aisha: See you at 8, and bring the cake",
};

/** Typing turns Send on and a tap on it clears the field, as in the conversation; it opens typed, so the page shows the state (AD0-52). */
function Typing() {
  const [text, setText] = useState("See you at 8");
  return (
    <Composer
      {...BASE}
      {...BUTTONS}
      text={text}
      onChange={setText}
      canSend={text.length > 0}
      onSend={() => setText("")}
    />
  );
}

export function ComposerPage() {
  return (
    <Variants>
      <Variant name="Empty: Send is off">
        <Composer {...BASE} {...BUTTONS} />
      </Variant>
      <Variant name="Typing: Send is on, a tap clears the field">
        <Typing />
      </Variant>
      <Variant name="A long message: the field grows, then scrolls">
        <Composer
          {...BASE}
          {...BUTTONS}
          text={
            "Thanks for sending the details. I will check the dates with the team on Monday, confirm the venue " +
            "with Ben, and come back to you with a time that works for everyone by the end of the day."
          }
          canSend
        />
      </Variant>
      <Variant name="A photo attached">
        <Composer
          {...BASE}
          {...BUTTONS}
          canSend
          attachment={{
            label: "Photo: lunch.jpg",
            icon: "photo",
            accessibilityLabel: "Remove attachment: Photo: lunch.jpg",
            onRemove: NOTHING,
          }}
        />
      </Variant>
      <Variant name="Waiting for the network, with a refusal">
        <Composer
          {...BASE}
          {...BUTTONS}
          notices={[
            {
              key: "queued",
              tone: "warning",
              icon: "clock",
              text: "Waiting for network · 1 queued",
              action: { label: "Try now", onPress: NOTHING },
            },
            {
              key: "attach",
              tone: "destructive",
              text: "That file is too large to send. The limit is 32 MB.",
            },
          ]}
        />
      </Variant>
      <Variant name="A reply's strip above the row">
        <Composer
          {...BASE}
          {...BUTTONS}
          strip={<Callout {...STRIP} />}
          text="Yes, see you there"
          canSend
        />
      </Variant>
      <Variant name="Nothing to refine for: the wand off; nothing to attach: no Attach">
        <Composer
          {...BASE}
          attach={{ ...ATTACH, items: [] }}
          refine={{ ...REFINE, onPress: null }}
        />
      </Variant>
      <Variant name="The chat cannot be written to from here">
        <Composer
          {...BASE}
          {...BUTTONS}
          disabled
          placeholder="Sending is not available here"
        />
      </Variant>
    </Variants>
  );
}
