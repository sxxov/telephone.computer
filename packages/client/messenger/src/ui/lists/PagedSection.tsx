import type { ReactElement, ReactNode } from "react";
import {
  couldNotRead,
  reading,
  showMore,
  TRY_AGAIN,
  type PagedRead,
} from "../../lib";
import { Callout, type CalloutProps } from "../feedback/Callout";
import { FormBlock } from "./FormBlock";
import { NativeRow } from "./native/NativeRow";
import { useTheme } from "../theme/useTheme";
import type { FormRowProps } from "./FormRow";
import { FormSection } from "./FormSection";
import { ReadOnContext } from "./readOn";
import {
  NativeSkeletonRow,
  type NativeSkeletonShape,
} from "./native/SkeletonRow";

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

/** How each item becomes a row. */
type PagedRows<Item> =
  | {
      /** A row's content for each item, and the key that keeps it. */
      row: (item: r<Item>) => FormRowProps & { key: string };
      item?: never;
    }
  | {
      /**
       * A keyed element that draws one `FormRow`, for a row that reads data
       * of its own (a Space's member count) and so must be a component.
       */
      item: (item: r<Item>) => ReactElement;
      row?: never;
    };

export type PagedSectionProps<Item> = PagedRows<Item> & {
  title?: string;
  footer?: string;
  read: PagedSectionRead<Item>;
  /** What the rows are, for the words the section says while it reads: "members". */
  noun: string;
  /** What an empty section says. */
  empty: string;
  /** A row before the items that acts on the list: "Invite people", "Select all chats". */
  lead?: FormRowProps;
  /** `FormRow`s after the read's rows and its status: "New Space", "Link a chat app". */
  after?: ReactNode;
  /** A callout under the group: what its last change failed with, as a `FormBlock` after it. */
  callout?: CalloutProps;
  /**
   * What its rows will have (OWN-6, T13): while the first page is read the
   * section draws placeholder rows of that shape, at the rows' own sizes,
   * where the "Reading" row would be, so when the rows arrive nothing in or
   * under the group moves. Without it the section says "Reading" on a row.
   */
  skeleton?: NativeSkeletonShape;
};

/** How many placeholder rows stand for the first page when the shape does not say. */
const SKELETON_ROWS = 2;

/** The placeholder rows of a first page being read: each its own seeded width, the first naming the region. */
function skeletonRows(shape: r<NativeSkeletonShape>): ReactElement[] {
  return Array.from({ length: shape.rows ?? SKELETON_ROWS }, (_, index) => (
    <NativeSkeletonRow
      key={`skeleton-${String(index)}`}
      shape={shape}
      index={index}
      seed={(index % 3) as 0 | 1 | 2}
      named={index === 0}
    />
  ));
}

/**
 * The row after the section's rows that says what the read is doing: reading
 * (the first page, or the next one), failed with "Try again" (the first page,
 * or a later one, whose rows stay), empty, or, on Android, "Show more"; iOS
 * reads on as the last row appears instead (`ReadOnContext`, so a row a
 * feature's component draws reads on too).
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

/** One item's row: the content `row` gives it, or the element `item` draws. */
function rowOf<Item>(
  props: r<PagedSectionProps<Item>>,
  item: r<Item>,
): ReactElement {
  if (props.item !== undefined) return props.item(item);
  const { key, ...row } = props.row(item);
  return <NativeRow key={key} {...row} />;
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
  const waiting = read.state === "pending" ? props.skeleton : undefined;
  const group = (
    <FormSection
      {...(props.title === undefined ? {} : { title: props.title })}
      {...(props.footer === undefined ? {} : { footer: props.footer })}
    >
      {props.lead === undefined ? null : (
        <NativeRow key="lead" {...props.lead} />
      )}
      {items.map((item: r<Item>, index: number) => {
        const drawn = rowOf(props, item);
        if (!readsOn || index !== items.length - 1) return drawn;
        return (
          <ReadOnContext key={drawn.key} value={read.loadMore}>
            {drawn}
          </ReadOnContext>
        );
      })}
      {waiting === undefined ? statusRow(props, ios) : skeletonRows(waiting)}
      {props.after}
    </FormSection>
  );
  if (props.callout === undefined) return group;
  return (
    <>
      {group}
      <FormBlock>
        <Callout {...props.callout} />
      </FormBlock>
    </>
  );
}
