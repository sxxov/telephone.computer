import type { ReactNode } from "react";
import { IconTile } from "../../../../ui/components/IconTile";
import { FormRow } from "../../../groups/components/form/FormRow";
import { FormSection } from "../../../groups/components/form/FormSection";
import { SPACES_CAPTION } from "../../settings-text";

export type SpacesViewProps = {
  /** Why the list is not shown yet, and the way to try again. */
  state: "loading" | "failed" | "ready";
  onRetry: () => void;
  more: { loading: boolean; onLoad: () => void } | null;
  onNew: () => void;
  /** Asks for the invitation code. */
  onJoin: () => void;
  /** The answer to the last try at joining, or "". */
  status: string;
  /** The Space rows. */
  children: ReactNode;
};

/**
 * The Spaces the person belongs to, with the rows that start or join one,
 * under a caption about leaving one.
 */
export function SpacesGroup(props: r<SpacesViewProps>) {
  return (
    <FormSection title="Spaces" footer={SPACES_CAPTION}>
      {props.state === "loading" && <FormRow title="Reading Spaces…" busy />}
      {props.state === "failed" && (
        <FormRow title="Could not load Spaces." tone="destructive" />
      )}
      {props.state === "failed" && (
        <FormRow
          tone="tint"
          title="Try again"
          leading={<IconTile icon="warning" tone="tint" />}
          onPress={props.onRetry}
        />
      )}
      {props.children}
      {props.more !== null && (
        <FormRow
          tone="tint"
          title={props.more.loading ? "Reading Spaces…" : "Show more Spaces"}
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
      <FormRow
        tone="tint"
        title="Join a Space"
        leading={<IconTile icon="invite" tone="tint" />}
        onPress={props.onJoin}
      />
      {props.status !== "" && (
        <FormRow title={props.status} tone="destructive" />
      )}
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
      leading={<IconTile icon="space" tone={{ kind: 3 }} />}
      onPress={props.onOpen}
    />
  );
}
