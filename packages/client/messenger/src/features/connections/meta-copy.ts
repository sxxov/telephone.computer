import { networkLabel } from "../../lib/network";
import type { IconName } from "../../ui/icons";
import type { MetaNetwork } from "./meta-login";

// What the Instagram and Messenger screens say (FTUE06, FTUE07, ui.md 3.11).
// The two differ in the app's name and in what its button says: Messenger
// signs in with a Facebook account.

type Fact = { icon: IconName; title: string; detail: string };

export type MetaCopy = {
  name: string;
  /** The intro's subtitle. */
  subtitle: string;
  /** The intro's primary button. */
  button: string;
  facts: readonly Fact[];
  /** What the app asks to do with the account, as the consent reads (ui.md 3.11). */
  consent: { title: string; permissions: readonly string[] };
};

/** The words for one network's link screens. */
export function metaCopy(network: MetaNetwork): MetaCopy {
  const name = networkLabel(network);
  const provider = network === "instagram" ? "Instagram" : "Facebook";
  return {
    name,
    subtitle: `You sign in on ${provider}'s own page, in a secure window, then come back here.`,
    button: `Continue with ${provider}`,
    facts: [
      {
        icon: "lock",
        title: "Opens in a secure window on this phone",
        detail: `You type your password on ${provider}'s page, never in this app.`,
      },
      {
        icon: "phone",
        title: "Only a sign-in token stays on this phone",
        detail: "Your password is not kept anywhere.",
      },
      {
        icon: "memory",
        title: "Memories come only from chats you choose",
        detail: "Those chats are processed to make memories, then discarded.",
      },
    ],
    consent: {
      title: "telephone.computer is asking to link this account.",
      permissions: [
        "Read your messages, on this phone",
        "Send a message only when you tap Send",
      ],
    },
  };
}
