import { PushedScreen } from "../../src/ui";
import { ConversationScreen } from "../../src/features/conversation/screens/ConversationScreen";

/** A chat opens at once on its first frame and takes its messages once the push has ended (the push rule). */
export default function ChatRoute() {
  return (
    <PushedScreen skeleton={null}>
      <ConversationScreen />
    </PushedScreen>
  );
}
