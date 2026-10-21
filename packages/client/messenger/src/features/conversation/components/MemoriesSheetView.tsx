import { ListSection, MemoryRow, Row, Sheet } from "../../../ui";
import { ownerChip, type MemoryEntry } from "../memory-marks";

/** The sheet's title, and the row that opens every memory of the message. */
const TITLE = "Memories";
const VIEW_ALL = "View all message memories…";
/** How many lines of a memory a row shows. */
const LINES = 3;

export type MemoriesSheetViewProps = {
  /** The message's first memories, in the order the API lists them; the sheet is closed while null. */
  entries: readonly MemoryEntry[] | null;
  /** How many memories cite the message: more than the entries add "View all". */
  count: number;
  /** The system closed the sheet: a drag down, a tap outside it, Back. */
  onClose: () => void;
  onOpenMemory: (id: string) => void;
  onViewAll: () => void;
};

/**
 * A message's memories in the kit's sheet (C137, R3-24): the platform's
 * sheet with its grabber or drag handle, titled Memories, over one group of
 * memories, each the one memory row (`MemoryRow`: its words in Body to three
 * lines, whose it is as a chip, the row's room), lighter than the sheet
 * (§0 R-1). Each opens its sources; "View all message memories…" ends the
 * group when the message has more.
 */
export function MemoriesSheetView(props: r<MemoriesSheetViewProps>) {
  const entries = props.entries ?? [];
  return (
    <Sheet
      open={props.entries !== null}
      onDismiss={props.onClose}
      title={TITLE}
      groups
    >
      <ListSection>
        {entries.map((entry: r<MemoryEntry>) => (
          <MemoryRow
            key={entry.id}
            text={entry.text}
            owner={ownerChip(entry).label}
            lines={LINES}
            onPress={() => props.onOpenMemory(entry.id)}
          />
        ))}
        {props.count > entries.length ? (
          <Row
            key="all"
            density="setting"
            title={VIEW_ALL}
            trailing={{ kind: "chevron" }}
            onPress={props.onViewAll}
          />
        ) : null}
      </ListSection>
    </Sheet>
  );
}
