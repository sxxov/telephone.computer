import {
  Callout,
  FormBlock,
  FormRow,
  PagedSection,
  type FormRowProps,
} from "../../../../ui";
import type { SyncRow } from "../../../sync/usage-text";

export type SpaceSyncViewProps = {
  /** The status row; null until the Space's usage is known (the group draws a placeholder row of its shape). */
  row: r<SyncRow> | null;
  /** The usage could not be read: the group says so, with Try again. */
  failed: boolean;
  onRetry: () => void;
  /** The call Resume is making (a history call is running): its row waits and is off. */
  resuming: boolean;
  onResume: () => void;
  onUpgrade: () => void;
  /** What the last history call failed with, in words, or "". */
  failure: string;
};

/** What the status row will be: a state's tile, its title and the figures under it. */
const SYNC_ROWS = {
  leading: "tile",
  subtitle: true,
  rows: 1,
  label: "Loading sync status",
} as const;

/** The tile of a state: red when memorising stopped, the quiet grey otherwise (an accent tile marks only a row that adds, AD2-2). */
function tone(row: r<SyncRow>): "neutral" | "destructive" {
  return row.state === "exhausted" ? "destructive" : "neutral";
}

/** The status as a row of the group. */
function statusRow(row: r<SyncRow>): FormRowProps & { key: string } {
  return {
    key: "sync",
    title: row.title,
    subtitle: row.subtitle,
    leading: { kind: "tile", icon: row.icon, tone: tone(row) },
  };
}

/** What a group with no status yet says it is reading, and that it failed. */
function readOf(props: r<SpaceSyncViewProps>) {
  const { row } = props;
  const state = row !== null ? "ready" : props.failed ? "failed" : "pending";
  return {
    items: row === null ? [] : [row],
    state,
    failed: props.failed,
    hasMore: false,
    loadingMore: false,
    loadMore: () => undefined,
    retry: props.onRetry,
  } as const;
}

/** Resume and Upgrade, as the group's last rows (an array, so each row stays a child the group lays out). */
function actions(props: r<SpaceSyncViewProps>, row: r<SyncRow>) {
  return [
    ...(row.resume === null
      ? []
      : [
          <FormRow
            key="resume"
            title="Resume"
            busy={props.resuming}
            disabled={props.resuming}
            onPress={props.onResume}
          />,
        ]),
    ...(row.upgrade
      ? [
          <FormRow
            key="upgrade"
            title="Upgrade"
            trailing={{ kind: "chevron" }}
            onPress={props.onUpgrade}
          />,
        ]
      : []),
  ];
}

/**
 * The Space's sync status on its own screen (C134, moved from Settings by C137): its state with the month's figures
 * under it (live messages paused when the month's quota is used, even while the gift keeps history going), Resume
 * when history is paused, and Upgrade, for the owner, when the month's messages are used up. The group is there from
 * the page's first frame: a placeholder row until the status is known, which the real row takes in place.
 */
export function SpaceSyncView(props: r<SpaceSyncViewProps>) {
  const { row } = props;
  return (
    <>
      <PagedSection
        title="Sync status"
        leadingColumn="glyph"
        noun="sync status"
        empty="Sync status is not available."
        read={readOf(props)}
        skeleton={SYNC_ROWS}
        row={statusRow}
        after={row === null ? null : actions(props, row)}
      />
      {props.failure !== "" && (
        <FormBlock>
          <Callout tone="destructive" body={props.failure} />
        </FormBlock>
      )}
    </>
  );
}
