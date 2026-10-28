import { Composer as KitComposer } from "../../../ui";
import { composerProps } from "../../composer/composer-props";
import type { ComposerModel } from "../../composer/hooks/useComposer";

type ComposerProps = {
  model: ComposerModel;
  /** The reply sheet's Ask field is in use: only the strip and the notices show. */
  hideRow?: boolean;
  /** The row's own height, from its layout (`useFloatingLayout`). */
  onRowHeight?: (height: number) => void;
};

/**
 * The composer of one chat: its draft, Send and Attach from `useComposer`'s
 * model, on the kit's `Composer` (ui.md 3.2). Sending is always a tap on Send.
 */
export function ChatComposer(props: r<ComposerProps>) {
  return (
    <KitComposer
      {...composerProps(props.model)}
      asking={props.hideRow === true}
      {...(props.onRowHeight === undefined
        ? {}
        : { onRowHeight: props.onRowHeight })}
    />
  );
}
