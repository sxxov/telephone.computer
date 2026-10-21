import type { ReactNode } from "react";
import { Composer as KitComposer } from "../../../ui";
import { composerProps } from "../../composer/composer-props";
import type { ComposerModel } from "../../composer/hooks/useComposer";

type ComposerProps = {
  model: ComposerModel;
  /** Opens the refine panel; null when there is nothing to refine for, which leaves the refine glyph out. */
  onRefine: (() => void) | null;
  /** The reply's strip, the one reply indicator, above the rest of the composer; null when there is no reply. */
  strip: ReactNode;
  /** The reply sheet's Ask field is in use: only the strip and the notices show. */
  hideRow?: boolean;
};

/**
 * The composer of one chat: its draft, Send and Attach from `useComposer`'s
 * model, on the kit's `Composer` (ui.md 3.2). Sending is always a tap on Send.
 */
export function ChatComposer(props: r<ComposerProps>) {
  return (
    <KitComposer
      {...composerProps(props.model, props.onRefine)}
      strip={props.strip}
      asking={props.hideRow === true}
    />
  );
}
