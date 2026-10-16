import { NETWORKS } from "../../ui/networks";
import type { IconName } from "../../ui/icons";
import type { MetaNetwork } from "./meta-login";

// What the Instagram and Messenger screens say (FTUE06, FTUE07). The two
// differ in the app's name and in what its button says: Messenger signs in
// with a Facebook account.

type Fact = { icon: IconName; title: string; detail: string };

export type MetaCopy = {
  name: string;
  /** The intro's subtitle. */
  subtitle: string;
  /** The intro's primary button. */
  button: string;
  facts: readonly Fact[];
};

/** The words for one network's link screens. */
export function metaCopy(network: MetaNetwork): MetaCopy {
  const name = NETWORKS[network].label;
  const provider = network === "instagram" ? "Instagram" : "Facebook";
  return {
    name,
    subtitle: `You sign in with your ${provider} account. The steps are the ones ${provider} asks for.`,
    button: `Continue with ${provider}`,
    facts: [
      {
        icon: "lock",
        title: `You sign in to ${provider}`,
        detail: "Use the account you chat with.",
      },
      {
        icon: "phone",
        title: `Your login stays with ${provider}`,
        detail: "Only a sign-in token stays on this phone.",
      },
      {
        icon: "memory",
        title: "Chats stay on this phone",
        detail: "Only memories you choose to share ever leave it.",
      },
    ],
  };
}
