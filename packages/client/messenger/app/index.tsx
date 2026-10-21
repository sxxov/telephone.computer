import { Redirect } from "expo-router";
import { useEffect } from "react";
import { useEntry } from "../src/features/auth/entry";
import { firstRun } from "../src/features/auth/first-run";

/**
 * Where the app opens. It decides before it draws anything, so a phone that
 * is signed out goes to the welcome screen and never shows Chats first: Chats
 * for a returning person, the first run for a new one.
 */
export default function Index() {
  const { entry } = useEntry(false);
  const target = entry.kind === "go" ? entry.path : null;
  useEffect(() => {
    if (target !== null) firstRun.begin();
  }, [target]);
  // Nothing is drawn while it waits: the stack's page colour shows (the shell sets it).
  if (entry.kind === "wait") return null;
  return <Redirect href={target ?? "/chats"} />;
}
