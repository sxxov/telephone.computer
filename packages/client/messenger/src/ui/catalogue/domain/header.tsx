import {
  ConversationHeader,
  useBarActions,
  type ConversationHeaderProps,
} from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";

const GROUP: ConversationHeaderProps = {
  title: "Tan family",
  network: "whatsapp",
  members: "6 members",
  avatar: { name: "Tan family", kind: "group" },
  onPress: NOTHING,
  accessibilityLabel: "Tan family, 6 members. Open chat settings",
};

const DIRECT: ConversationHeaderProps = {
  title: "A very long name that has to stop short of the buttons",
  network: "instagram",
  avatar: { name: "Ben" },
  onPress: NOTHING,
  accessibilityLabel: "Ben. Open chat settings",
};

/** The title as the page's own bar shows it, with Search at the trailing side; the same view is drawn below it. */
export function ConversationHeaderPage() {
  const actions = useBarActions({
    title: <ConversationHeader {...GROUP} />,
    trailing: [{ label: "Search this chat", icon: "search", onPress: NOTHING }],
  });
  return (
    <>
      {actions}
      <Variants>
        <Variant name="A group: the title in the bar above, drawn here">
          <ConversationHeader {...GROUP} />
        </Variant>
        <Variant name="A direct chat with a long name, no count">
          <ConversationHeader {...DIRECT} />
        </Variant>
      </Variants>
    </>
  );
}
