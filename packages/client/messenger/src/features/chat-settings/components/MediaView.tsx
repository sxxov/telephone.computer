import type { ReactElement } from "react";
import { FormRow, FormSection, MediaStrip } from "../../../ui";

export type MediaViewProps = {
  /** How many photos, videos, links and files the chat has, as the row's value. */
  value: string;
  /** The newest photos and videos, one tile each; empty when the chat has none. */
  tiles: readonly ReactElement[];
  /** Opens the gallery. */
  onOpen: () => void;
};

/**
 * The chat's media, links and docs (ui.md 3.5): the row that opens the
 * gallery, under a strip of the newest photos. The settings screen shows it
 * only when the chat has some.
 */
export function MediaView(props: r<MediaViewProps>) {
  return (
    <FormSection>
      {props.tiles.length === 0 ? null : <MediaStrip>{props.tiles}</MediaStrip>}
      <FormRow
        title="Media, links and docs"
        leading={{ kind: "tile", icon: "photos", tone: "accent" }}
        trailing={{ kind: "value", value: props.value, chevron: true }}
        onPress={props.onOpen}
      />
    </FormSection>
  );
}
