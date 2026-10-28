import { PushedScreen } from "../../src/ui";
import { ConversationScreen } from "../../src/features/conversation/screens/ConversationScreen";

/**
 * A chat opens at once on its first frame (the push rule, OWN-6): the conversation's own opening frame, the chat's header
 * from its list row, the placeholder messages and the composer at its final height. The same screen then takes its
 * messages once the push has ended; it is one tree (same type, same place), so nothing is mounted twice and the
 * header and the composer stay where they are.
 */
export default function ChatRoute() {
  return (
    <PushedScreen skeleton={<ConversationScreen opening />}>
      <ConversationScreen />
    </PushedScreen>
  );
}
