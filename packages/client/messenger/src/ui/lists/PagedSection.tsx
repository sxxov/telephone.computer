import { useWindowDimensions } from "react-native";
import {
  cloneElement,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  couldNotRead,
  reading,
  showMore,
  TRY_AGAIN,
  type PagedRead,
} from "../../lib";
import { Callout, type CalloutProps } from "../feedback/Callout";
import { useCoverFade, type CoverFade } from "../feedback/coverFade";
import { useLoaderVisible } from "../feedback/useLoaderVisible";
import { FormBlock } from "./FormBlock";
import { NativeRow } from "./native/NativeRow";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import type { FormRowProps } from "./FormRow";
import { FormSection } from "./FormSection";
import { ReadOnContext } from "./readOn";
import {
  LoaderRowCover,
  slotHeight,
  withoutEnd,
} from "./native/LoaderRowCover";
import { RevealSlot } from "./native/RevealSlot";
import {
  Closing,
  useRememberedCount,
  useSettling,
  useSlots,
} from "./native/pagedSettling";
import {
  placeholderRow,
  SkeletonRowCover,
  type ButtonFrame,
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
> & {
  /** A failed read is being asked again: its failed row stays, and its Try again waits for the answer. */
  retrying?: boolean;
};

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
  /**
   * What leads the group's rows, declared by the group (a list of people: `avatar`; a list of symbols, tiles or logos:
   * `glyph`): its action row (`lead`, `after`) is a disc of that column's size beside them. Never inferred from the rows,
   * which are slots and item components the group cannot read.
   */
  leadingColumn?: "avatar" | "glyph";
  /** A callout under the group: what its last change failed with, as a `FormBlock` after it. */
  callout?: CalloutProps;
  /**
   * What its rows will have (OWN-6, T13): while the first page is read the
   * section draws placeholder rows of that shape, real rows of the shape's own
   * parts with a skeleton over them, where the "Reading" row would be. The rows
   * that arrive take their places under the same skeletons, which stay whole
   * while the platform draws them and then fade out over them (`useCoverFade`),
   * so nothing in or under the group moves and no row appears a frame late.
   * Without it the section says "Reading" on a row.
   */
  skeleton?: NativeSkeletonShape;
};

/** A row outside a slot has no skeleton to report to. */
const NO_FRAME = () => undefined;

/** A press that does nothing: Try again while its retry is in flight. */
const NO_PRESS = () => undefined;

/** The key of the row in a slot, placeholder or real. */
const SLOT_ROW = "row";

/**
 * The slot a row of the first page sits in: one container throughout, with its skeleton over it until the reveal is
 * over. `row` draws the slot's row; the placeholder's button reports its drawn size through the function it is given,
 * and the skeleton's pill takes it.
 */
function Slot(
  props: r<{
    shape: NativeSkeletonShape;
    index: number;
    cover: CoverFade;
    /** The words of the loader that stands over this slot in place of a skeleton (a group whose count is unknown). */
    loader?: string;
    /** The loader's rule lets its indicator and words up (300 ms into the wait). */
    loaderUp?: boolean;
    row: (onFrame: (box: ButtonFrame) => void) => ReactElement;
  }>,
) {
  const { shape, index, cover } = props;
  const [frame, setFrame] = useState<ButtonFrame | null>(null);
  const report = (box: ButtonFrame) =>
    setFrame((was: ButtonFrame | null) =>
      was !== null && was.width === box.width && was.height === box.height
        ? was
        : { width: box.width, height: box.height },
    );
  return (
    <RevealSlot
      cover={
        cover.covered && props.loader !== undefined ? (
          <LoaderRowCover
            shape={shape}
            label={props.loader}
            opacity={cover.opacity}
            up={props.loaderUp === true}
          />
        ) : cover.covered ? (
          <SkeletonRowCover
            shape={shape}
            index={index}
            seed={(index % 3) as 0 | 1 | 2}
            named={index === 0}
            opacity={cover.opacity}
            buttonFrame={frame}
          />
        ) : null
      }
    >
      {props.row(report)}
    </RevealSlot>
  );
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
  retryBusy: boolean,
  minHeight?: number,
): ReactElement | null {
  const { read, noun } = props;
  if (read.state === "pending" || (ios && read.loadingMore))
    return <NativeRow key="status" title={reading(noun)} busy />;
  if (read.state === "failed" || (read.failed && !read.loadingMore))
    return (
      <NativeRow
        key="status"
        title={couldNotRead(noun)}
        {...(minHeight === undefined ? {} : { minHeight })}
        // The kit's status glyph in the container the rows' own glyphs sit in, so the title keeps their keyline.
        leading={{ kind: "tile", icon: "warning" }}
        trailing={{
          kind: "button",
          label: TRY_AGAIN,
          // A retry in flight takes no second press from its first frame; its spinner comes up by the loader's rule.
          onPress: read.retrying === true ? NO_PRESS : read.retry,
          ...(retryBusy ? { busy: true } : {}),
        }}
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
 * One item's row: the content `row` gives it, or the element `item` draws.
 * `slot` keys it as its slot's row, the key its placeholder has, so the
 * placeholder's native row is updated in place and not built again under the
 * skeleton (a row built again takes a frame the skeleton's host may not keep).
 */
function rowOf<Item>(
  props: r<PagedSectionProps<Item>>,
  item: r<Item>,
  slot: boolean,
): ReactElement {
  if (props.item !== undefined) {
    const drawn = props.item(item);
    return slot ? cloneElement(drawn, { key: SLOT_ROW }) : drawn;
  }
  const { key, ...row } = props.row(item);
  return <NativeRow key={slot ? SLOT_ROW : key} {...row} />;
}

/** The row of an item (the last reads the next page on when the section reads on as its last row appears), in its slot or after them. */
function itemRow<Item>(
  props: r<PagedSectionProps<Item>>,
  items: readonly r<Item>[],
  readsOn: boolean,
  item: r<Item>,
  index: number,
  slots: number,
): ReactElement {
  const drawn = rowOf(props, item, index < slots);
  if (!readsOn || index !== items.length - 1) return drawn;
  return (
    <ReadOnContext key={drawn.key} value={props.read.loadMore}>
      {drawn}
    </ReadOnContext>
  );
}

/** A slot's placeholder row: the real row of the shape's own parts, which reports its button's frame. */
const placeholderOf =
  (shape: r<NativeSkeletonShape>, index: number) =>
  (onFrame: (box: ButtonFrame) => void) => (
    <NativeRow key={SLOT_ROW} {...placeholderRow(shape, index, onFrame)} />
  );

/** What `PagedSection` has worked out for its rows. */
type PagedPlan = {
  slots: number;
  cover: CoverFade;
  settling: ReturnType<typeof useSettling>;
  ios: boolean;
  waiting: boolean;
  readsOn: boolean;
  /** The loader row standing over slot 0 (a group whose count was never known): its words, and whether they are up. */
  loader: string | undefined;
  loaderUp: boolean;
  /** The first page's failure row, which takes slot 0; `filled` is how many slots the answer fills (its rows, or that row). */
  failure: ReactElement | null;
  filled: number;
  /** The slot under the loader has no trailing button: the platform draws a button's glass above the loader's cover. */
  bare: boolean;
};

/** The group's rows: placeholders while the first page is read, then its rows (the first page's in their slots). */
function pagedRows<Item>(
  props: r<PagedSectionProps<Item>>,
  items: readonly r<Item>[],
  plan: r<PagedPlan>,
): ReactElement[] {
  const { skeleton } = props;
  const { slots, cover, settling } = plan;
  const inSlot = (
    index: number,
    row: (onFrame: (box: ButtonFrame) => void) => ReactElement,
    covering: CoverFade = cover,
  ) => {
    if (skeleton === undefined || index >= slots) return row(NO_FRAME);
    const slot = (
      <Slot
        key={`slot-${String(index)}`}
        shape={skeleton}
        index={index}
        cover={covering}
        row={row}
        {...(plan.loader === undefined
          ? {}
          : { loader: plan.loader, loaderUp: plan.loaderUp })}
      />
    );
    return plan.ios ? (
      slot
    ) : (
      <Closing
        key={`slot-${String(index)}`}
        closing={settling.closing && index >= plan.filled}
        gone={settling.closed && index >= plan.filled}
      >
        {slot}
      </Closing>
    );
  };
  const shape = skeleton as r<NativeSkeletonShape>;
  const placeholder = (index: number) =>
    placeholderOf(plan.bare ? withoutEnd(shape) : shape, index);
  if (plan.waiting)
    return Array.from({ length: slots }, (_, index) =>
      inSlot(index, placeholder(index)),
    );
  // The placeholders that stay under their whole cover until the rows' cover is gone, and then leave.
  const leaving = () =>
    Array.from({ length: settling.leaving }, (_, at) =>
      inSlot(plan.filled + at, placeholder(plan.filled + at), {
        covered: true,
        opacity: settling.whole,
      }),
    );
  if (plan.failure !== null && slots > 0)
    return [
      inSlot(0, () =>
        cloneElement(plan.failure as ReactElement, { key: SLOT_ROW }),
      ),
      ...leaving(),
    ];
  return [
    ...items
      .slice(0, settling.shown)
      .map((item: r<Item>, index: number) =>
        inSlot(index, () =>
          itemRow(props, items, plan.readsOn, item, index, slots),
        ),
      ),
    ...leaving(),
  ];
}

/** What the read's answer fills the slots with: the first page's failure row (which takes slot 0), or its items. */
function answerOf<Item>(
  props: r<PagedSectionProps<Item>>,
  ios: boolean,
  retryBusy: boolean,
  slots: number,
  theme: r<Theme>,
) {
  const { read, skeleton } = props;
  // The failure row takes slot 0, so it is as tall as the placeholder row it replaces: nothing under it moves at the swap.
  const failure =
    read.state === "failed" && slots > 0 && skeleton !== undefined
      ? statusRow(props, ios, retryBusy, slotHeight(theme, skeleton))
      : null;
  return {
    failure,
    filled: failure === null ? read.items.length : 1,
    answered: read.state === "ready" || read.state === "empty",
  };
}

/** The group's title and footer, as `FormSection` takes them. */
function captions<Item>(props: r<PagedSectionProps<Item>>) {
  return {
    ...(props.title === undefined ? {} : { title: props.title }),
    ...(props.footer === undefined ? {} : { footer: props.footer }),
    ...(props.leadingColumn === undefined
      ? {}
      : { leadingColumn: props.leadingColumn }),
  };
}

/**
 * A native group read a page at a time from `usePagedRead` (the account's
 * devices, Spaces and chat apps, a Space's members): its rows, then one row
 * for what the read is doing (`statusRow`). On iOS the last row's appearing
 * reads the next page; on Android the person asks with "Show more".
 */
export function PagedSection<Item>(props: r<PagedSectionProps<Item>>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const { fontScale } = useWindowDimensions();
  const { read, skeleton } = props;
  const waiting = read.state === "pending" && skeleton !== undefined;
  const cover = useCoverFade(waiting);
  // Try again's spinner is the button's own busy state (never `disabled`, which is "cannot"), by the loader's rule: not
  // before the retry has taken 300 ms, then up at least 500 ms, so a quick answer shows no spinner and none flashes away.
  const retryBusy = useLoaderVisible(read.retrying === true);
  // `r<>` of a type parameter is opaque to TypeScript: each item of `r<{ items: Item[] }>` is an `r<Item>`.
  const items = read.items as readonly r<Item>[];
  const readsOn = ios && read.hasMore && !read.loadingMore && !read.failed;
  const { slots, unknown, loaderUp } = useSlots(skeleton, waiting);
  const { failure, filled, answered } = answerOf(
    props,
    ios,
    retryBusy,
    slots,
    theme,
  );
  useRememberedCount(skeleton?.remember, answered, items.length);
  const waited = useRef(waiting);
  if (waiting) waited.current = true;
  const settling = useSettling({
    ios,
    covered: cover.covered,
    waited: waited.current,
    // A failure is an answer for the placeholders: they leave as they do for rows.
    answered: answered || failure !== null,
    count: filled,
    slots,
  });
  const rows = pagedRows(props, items, {
    slots,
    cover,
    settling,
    ios,
    waiting,
    readsOn,
    loader: unknown ? reading(props.noun) : undefined,
    loaderUp,
    failure,
    filled,
    // Past the text size where the button goes under the words (it then sets the row's height), the row keeps it.
    bare: unknown && fontScale < theme.layout.largeTextFrom,
  });
  const group = (
    <FormSection {...captions(props)}>
      {props.lead === undefined ? null : (
        <NativeRow key="lead" {...props.lead} />
      )}
      {rows}
      {waiting || failure !== null ? null : statusRow(props, ios, retryBusy)}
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
