import { useLayout } from "../primitives/layout";
import type { Layout } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";
import { AndroidInfoPopover, IosInfoPopover } from "./native/popover";

export type InfoPopoverProps = {
  /** What the mark explains, as the explanation's heading. */
  title: string;
  /** The short explanation. */
  body: string;
  /** What a screen reader says for the (i): "About sync status". */
  accessibilityLabel: string;
  layout?: Layout;
};

/**
 * A tappable (i) beside a status mark that needs a word of explanation
 * (DC-38): a tap shows the heading and the explanation next to it, as the
 * platform draws it: a SwiftUI popover on iOS, M3's rich tooltip on
 * Android. A tap outside closes it. Not for anything the person must act on:
 * that is a dialog (`dialogs`).
 */
export function InfoPopover(props: r<InfoPopoverProps>) {
  const theme = useTheme();
  const layout = useLayout(props.layout);
  const explanation = {
    title: props.title,
    body: props.body,
    accessibilityLabel: props.accessibilityLabel,
  };
  return theme.platform === "android" ? (
    <AndroidInfoPopover explanation={explanation} layout={layout} />
  ) : (
    <IosInfoPopover explanation={explanation} layout={layout} />
  );
}
