import type { ReactElement } from "react";
import { IconTile } from "../../../ui/components/IconTile";
import { FormCustom } from "../../groups/components/form/FormCustom";
import { FormRow } from "../../groups/components/form/FormRow";
import { FormSection } from "../../groups/components/form/FormSection";

export type MediaViewProps = {
  /** How many photos, videos, links and files the chat has, as the row's value. */
  value: string;
  /** The newest photos and videos as tiles in one row; null when the chat has none. */
  strip: ReactElement | null;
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
      {props.strip !== null && <FormCustom>{props.strip}</FormCustom>}
      <FormRow
        title="Media, links and docs"
        value={props.value}
        chevron
        leading={<IconTile icon="photos" tone="tint" />}
        onPress={props.onOpen}
      />
    </FormSection>
  );
}
