import type { SourceNetwork } from "@common/contracts/source";
import type { IconName } from "./icons";

/**
 * What a source network is called on screen, and its generic symbol (a chat
 * bubble, a camera, a bolt) for places that draw a symbol in a symbol's slot,
 * such as a bar button. Badges and tiles draw the real logo (`BrandLogo`, C137).
 */
export const NETWORKS: Record<
  SourceNetwork,
  { label: string; icon: IconName }
> = {
  whatsapp: { label: "WhatsApp", icon: "whatsapp" },
  instagram: { label: "Instagram", icon: "instagram" },
  facebook_messenger: { label: "Messenger", icon: "messenger" },
};
