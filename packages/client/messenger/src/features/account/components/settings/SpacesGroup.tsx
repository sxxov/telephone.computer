import type { ReactElement } from "react";
import { useRememberedShape } from "../../../last-known";
import { FormRow, PagedSection, type PagedSectionProps } from "../../../../ui";
import type { GroupItem } from "../../../groups/requests";
import { SPACES_CAPTION } from "../../settings-text";

export type SpacesViewProps = {
  /** The Spaces, read a page at a time. */
  read: PagedSectionProps<GroupItem>["read"];
  /** A Space's row, which reads its member count itself. */
  space: (group: r<GroupItem>) => ReactElement;
  onNew: () => void;
};

/** What a Space's row will be while the Spaces are read: its icon, its name and role, and the chevron that opens it (OWN-6). */
const SPACE_ROWS = {
  leading: "tile",
  subtitle: true,
  trailing: "chevron",
  rows: 1,
  label: "Loading Spaces",
} as const;

/**
 * The Spaces the person belongs to, with the row that starts one, under a
 * caption about leaving one. Invites to join one show in the app by themselves
 * (C137), so there is no code to enter.
 */
export function SpacesGroup(props: r<SpacesViewProps>) {
  return (
    <PagedSection
      title="Spaces"
      leadingColumn="glyph"
      footer={SPACES_CAPTION}
      noun="Spaces"
      empty="No Spaces yet."
      read={props.read}
      skeleton={useRememberedShape(SPACE_ROWS, "settings.spaces", props.read)}
      item={props.space}
      after={
        <FormRow
          title="New Space"
          leading={{ kind: "tile", icon: "add", tone: "accent" }}
          onPress={props.onNew}
        />
      }
    />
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
      leading={{ kind: "tile", icon: "space" }}
      trailing={{ kind: "chevron" }}
      onPress={props.onOpen}
    />
  );
}
