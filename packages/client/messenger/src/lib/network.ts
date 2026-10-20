import type { SourceNetwork } from "@common/contracts/source";

/** The source networks the app links, in the order lists and fan-outs read them. */
export const NETWORKS = [
  "whatsapp",
  "facebook_messenger",
  "instagram",
] as const satisfies readonly SourceNetwork[];

const LABELS: Readonly<Record<SourceNetwork, string>> = {
  whatsapp: "WhatsApp",
  facebook_messenger: "Messenger",
  instagram: "Instagram",
};

/** What a source network is called on screen. */
export function networkLabel(network: SourceNetwork): string {
  return LABELS[network];
}
