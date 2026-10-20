import type { ReactNode } from "react";
import { IconTile } from "../../../../ui/components/IconTile";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";
import { SPACES_CAPTION } from "../../settings-text";
import {
  TRY_AGAIN,
  couldNotRead,
  reading,
  showMore,
} from "../../../../lib/copy";

export type SpacesViewProps = {
  /** Why the list is not shown yet, and the way to try again. */
  state: "loading" | "failed" | "ready";
  onRetry: () => void;
  more: { loading: boolean; onLoad: () => void } | null;
  onNew: () => void;
  /** The Space rows. */
  children: ReactNode;
};

/**
 * The Spaces the person belongs to, with the row that starts one, under a
 * caption about leaving one. Invites to join one show in the app by themselves
 * (C137), so there is no code to enter.
 */
export function SpacesGroup(props: r<SpacesViewProps>) {
  return (
    <FormSection title="Spaces" footer={SPACES_CAPTION}>
      {props.state === "loading" && <FormRow title={reading("Spaces")} busy />}
      {props.state === "failed" && (
        <FormRow title={couldNotRead("Spaces")} tone="destructive" />
      )}
      {props.state === "failed" && (
        <FormRow
          tone="tint"
          title={TRY_AGAIN}
          leading={<IconTile icon="warning" tone="tint" />}
          onPress={props.onRetry}
        />
      )}
      {props.children}
      {props.more !== null && (
        <FormRow
          tone="tint"
          title={props.more.loading ? reading("Spaces") : showMore("Spaces")}
          busy={props.more.loading}
          disabled={props.more.loading}
          leading={<IconTile icon="more" tone="tint" />}
          onPress={props.more.onLoad}
        />
      )}
      <FormRow
        tone="tint"
        title="New Space"
        leading={<IconTile icon="add" tone="tint" />}
        onPress={props.onNew}
      />
    </FormSection>
  );
}

/** One Space in the list: where it goes, and what the row says about it. */
export type SpaceRowViewProps = {
  name: string;
  /** "Owner · 4 members". */
  subtitle: string;
  onOpen: () => void;
};

/** A Space the person belongs to; it opens the Space. */
export function SpaceRowView(props: r<SpaceRowViewProps>) {
  return (
    <FormRow
      title={props.name}
      subtitle={props.subtitle}
      chevron
      leading={<IconTile icon="space" tone="muted" shape={{ role: "space" }} />}
      onPress={props.onOpen}
    />
  );
}
