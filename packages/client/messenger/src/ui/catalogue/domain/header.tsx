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

/** The title as the page's own bar shows it, a long name between back and Search; both samples are drawn below it at the bar's width. */
export function ConversationHeaderPage() {
  const actions = useBarActions({
    title: <ConversationHeader {...DIRECT} />,
    trailing: [{ label: "Search this chat", icon: "search", onPress: NOTHING }],
  });
  return (
    <>
      {actions}
      <Variants>
        <Variant name="A group">
          <ConversationHeader {...GROUP} />
        </Variant>
        <Variant name="A direct chat with a long name, no count: in the bar above too">
          <ConversationHeader {...DIRECT} />
        </Variant>
        <Variant name="A chat still being found (a link or a notification before its list row is read): a plate and a name placeholder, no word, nothing to press">
          <ConversationHeader {...DIRECT} pending />
        </Variant>
      </Variants>
    </>
  );
}
