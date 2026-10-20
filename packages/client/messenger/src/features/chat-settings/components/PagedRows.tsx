import { useTheme } from "../../../ui/theme/useTheme";
import { FormRow } from "../../../ui/form/FormRow";
import { FormSection } from "../../../ui/form/FormSection";
import { readsMoreOnAppear, type More } from "../paging";
import type { PagedState } from "../../../lib/query/paged-read";
import type { TextRow } from "../rows";
import { TRY_AGAIN } from "../../../lib/copy";

export type PagedRowsProps = {
  /** What the list is doing: its rows are in, it is being read, the read failed, or it is empty. */
  state: PagedState;
  /** What each state says in place of rows. */
  texts: { reading: string; failed: string; empty: string };
  onRetry: () => void;
  rows: readonly r<TextRow>[];
  /** The next page of the list; null when the last page is in. */
  more: More | null;
  /** Opens the address of a row that has one; a list whose rows have none leaves it out. */
  onOpenLink?: (url: string) => void;
};

/** A row with an address is the tint of an action and opens it; any other row is information. */
function opens(
  link: string | undefined,
  open: ((url: string) => void) | undefined,
) {
  return link === undefined || open === undefined
    ? {}
    : { tone: "tint" as const, onPress: () => open(link) };
}

/**
 * A list of text rows the platform draws, read a page at a time: the starred
 * messages and the gallery's links and files. A row with an address opens it;
 * the others are information. On iOS the last row reads the next page as it
 * comes into view, on Android a "Show more" row does.
 */
export function PagedRows(props: r<PagedRowsProps>) {
  const ios = useTheme().platform === "ios";
  const { more } = props;
  return (
    <FormSection>
      {props.state === "pending" && (
        <FormRow title={props.texts.reading} busy />
      )}
      {props.state === "failed" && (
        <FormRow title={props.texts.failed} tone="destructive" />
      )}
      {props.state === "failed" && (
        <FormRow tone="tint" title={TRY_AGAIN} onPress={props.onRetry} />
      )}
      {props.state === "empty" && <FormRow title={props.texts.empty} />}
      {props.rows.map((row: r<TextRow>, index: number) => (
        <FormRow
          key={row.key}
          title={row.title}
          accessibilityLabel={row.label}
          {...(row.subtitle === undefined ? {} : { subtitle: row.subtitle })}
          {...opens(row.link, props.onOpenLink)}
          {...readsMoreOnAppear(ios, index, props.rows.length, more)}
        />
      ))}
      {!ios && more !== null && (
        <FormRow
          tone="tint"
          title={more.loading ? "Reading…" : "Show more"}
          busy={more.loading}
          disabled={more.loading}
          onPress={more.onLoad}
        />
      )}
    </FormSection>
  );
}
