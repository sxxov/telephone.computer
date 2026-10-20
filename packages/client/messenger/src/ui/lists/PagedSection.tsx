import { couldNotRead, reading, showMore } from "../../lib";
import type { PagedRead } from "../../lib";
import { FormRow, type FormRowProps } from "./FormRow";
import { FormSection } from "./FormSection";
import { ListStatus } from "./ListStatus";

/** What a paged section reads of `usePagedRead`'s result. */
type PagedSectionRead<Item> = Pick<
  PagedRead<unknown, Item>,
  "items" | "state" | "hasMore" | "loadingMore" | "loadMore" | "retry"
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
 * A native group read a page at a time: reading, failed with a retry, empty,
 * and more. Stub: rows, a status and a "show more" row; UL-12 reads on as the
 * last row appears on iOS.
 */
export function PagedSection<Item>(props: r<PagedSectionProps<Item>>) {
  const { read } = props;
  // `r<>` of a type parameter is opaque to TypeScript: each item of `r<{ items: Item[] }>` is an `r<Item>`.
  const items = read.items as readonly r<Item>[];
  return (
    <FormSection
      {...(props.title === undefined ? {} : { title: props.title })}
      {...(props.footer === undefined ? {} : { footer: props.footer })}
    >
      {items.map((item: r<Item>) => {
        const { key, ...row } = props.row(item);
        return <FormRow key={key} {...row} />;
      })}
      {read.state === "pending" ? (
        <ListStatus state="loading" label={reading(props.noun)} />
      ) : read.state === "failed" ? (
        <ListStatus
          state="failed"
          label={couldNotRead(props.noun)}
          onRetry={read.retry}
        />
      ) : read.state === "empty" ? (
        <ListStatus state="empty" label={props.empty} />
      ) : read.hasMore ? (
        <FormRow
          title={showMore(props.noun)}
          onPress={read.loadMore}
          busy={read.loadingMore}
        />
      ) : null}
    </FormSection>
  );
}
