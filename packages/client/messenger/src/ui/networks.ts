import type { SourceNetwork } from "@common/contracts/source";
import type { IconName } from "./icons";

/**
 * What a source network is called on screen, and its generic badge mark: an
 * entry of the icon table (a chat bubble, a camera, a bolt), never a logo.
 */
export const NETWORKS: Record<
  SourceNetwork,
  { label: string; icon: IconName }
> = {
  whatsapp: { label: "WhatsApp", icon: "whatsapp" },
  instagram: { label: "Instagram", icon: "instagram" },
  facebook_messenger: { label: "Messenger", icon: "messenger" },
};
