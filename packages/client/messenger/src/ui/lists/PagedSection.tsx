import type { ReactElement } from "react";
import {
  couldNotRead,
  reading,
  showMore,
  TRY_AGAIN,
  type PagedRead,
} from "../../lib";
import { NativeRow } from "../form/NativeRow";
import { useTheme } from "../theme/useTheme";
import type { FormRowProps } from "./FormRow";
import { FormSection } from "./FormSection";

/** What a paged section reads of `usePagedRead`'s result. */
type PagedSectionRead<Item> = Pick<
  PagedRead<unknown, Item>,
  | "items"
  | "state"
  | "failed"
  | "hasMore"
  | "loadingMore"
  | "loadMore"
  | "retry"
>;

export type PagedSectionProps<Item> = {
  title?: string;
  footer?: string;
  read: PagedSectionRead<Item>;
  /** A row's content for each item, and the key that keeps it. */
  row: (item: r<Item>) => FormRowProps & { key: string };
  /** What the rows are, for the words the section says while it reads: "members". */
  noun: string;
  /** What an empty section says. */
  empty: string;
};

/**
 * The row after the section's rows that says what the read is doing: reading
 * (the first page, or the next one), failed with "Try again" (the first page,
 * or a later one, whose rows stay), empty, or, on Android, "Show more"; iOS
 * reads on as the last row appears instead.
 */
function statusRow<Item>(
  props: r<PagedSectionProps<Item>>,
  ios: boolean,
): ReactElement | null {
  const { read, noun } = props;
  if (read.state === "pending" || (ios && read.loadingMore))
    return <NativeRow key="status" title={reading(noun)} busy />;
  if (read.state === "failed" || (read.failed && !read.loadingMore))
    return (
      <NativeRow
        key="status"
        title={couldNotRead(noun)}
        trailing={{ kind: "button", label: TRY_AGAIN, onPress: read.retry }}
      />
    );
  if (read.state === "empty")
    return <NativeRow key="status" title={props.empty} />;
  if (ios || !read.hasMore) return null;
  return (
    <NativeRow
      key="status"
      title={showMore(noun)}
      onPress={read.loadMore}
      busy={read.loadingMore}
    />
  );
}

/**
 * A native group read a page at a time from `usePagedRead` (the account's
 * devices, Spaces and chat apps, a Space's members): its rows, then one row
 * for what the read is doing (`statusRow`). On iOS the last row's appearing
 * reads the next page; on Android the person asks with "Show more".
 */
export function PagedSection<Item>(props: r<PagedSectionProps<Item>>) {
  const ios = useTheme().platform === "ios";
  const { read } = props;
  // `r<>` of a type parameter is opaque to TypeScript: each item of `r<{ items: Item[] }>` is an `r<Item>`.
  const items = read.items as readonly r<Item>[];
  const readsOn = ios && read.hasMore && !read.loadingMore && !read.failed;
  return (
    <FormSection
      {...(props.title === undefined ? {} : { title: props.title })}
      {...(props.footer === undefined ? {} : { footer: props.footer })}
    >
      {items.map((item: r<Item>, index: number) => {
        const { key, ...row } = props.row(item);
        const last = index === items.length - 1;
        return (
          <NativeRow
            key={key}
            {...row}
            {...(readsOn && last ? { onAppear: read.loadMore } : {})}
          />
        );
      })}
      {statusRow(props, ios)}
    </FormSection>
  );
}
