import type { ReactNode } from "react";
import { IconTile } from "../../../../ui/components/IconTile";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";
import { SectionHeader } from "../../../../ui/components/SectionHeader";
import { SPACES_CAPTION } from "../../settings-text";

export type SpacesViewProps = {
  /** Why the list is not shown yet, and the way to try again. */
  state: "loading" | "failed" | "ready";
  onRetry: () => void;
  more: { loading: boolean; onLoad: () => void } | null;
  onNew: () => void;
  onJoin: () => void;
  /** The Space rows. */
  children: ReactNode;
};

/**
 * The Spaces the person belongs to, with the rows that start or join one,
 * under a caption about leaving one.
 */
export function SpacesGroup(props: r<SpacesViewProps>) {
  return (
    <>
      <SectionHeader title="Spaces" />
      <ListGroup inset="icon" footer={SPACES_CAPTION}>
        {props.state === "loading" && <ListRow title="Reading Spaces…" />}
        {props.state === "failed" && <ListRow title="Could not load Spaces." />}
        {props.state === "failed" && (
          <ListRow
            tinted
            title="Try again"
            leading={<IconTile icon="warning" tone="tint" />}
            onPress={props.onRetry}
          />
        )}
        {props.children}
        {props.more !== null && (
          <ListRow
            tinted
            title={props.more.loading ? "Reading Spaces…" : "Show more Spaces"}
            disabled={props.more.loading}
            leading={<IconTile icon="more" tone="tint" />}
            onPress={props.more.onLoad}
          />
        )}
        <ListRow
          tinted
          title="New Space"
          leading={<IconTile icon="add" tone="tint" />}
          onPress={props.onNew}
        />
        <ListRow
          tinted
          title="Join a Space"
          leading={<IconTile icon="invite" tone="tint" />}
          onPress={props.onJoin}
        />
      </ListGroup>
    </>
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
    <ListRow
      title={props.name}
      subtitle={props.subtitle}
      chevron
      leading={<IconTile icon="space" tone={{ kind: 3 }} />}
      onPress={props.onOpen}
    />
  );
}
