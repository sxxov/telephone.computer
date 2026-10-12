import { Redirect } from "expo-router";

// Conversations still open inside the chat list; M2b puts the read-model
// timeline on this route. Until then a chat link lands on the list.
export default function Chat() {
  return <Redirect href="/chats" />;
}
