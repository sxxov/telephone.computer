import {
  cloneElement,
  useEffect,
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
import { AnimatedVisibility, ExitTransition } from "@expo/ui/jetpack-compose";
import { Animated } from "react-native";
import { Callout, type CalloutProps } from "../feedback/Callout";
import { useCoverFade, type CoverFade } from "../feedback/coverFade";
import { useLoaderVisible } from "../feedback/useLoaderVisible";
import { FormBlock } from "./FormBlock";
import { NativeRow } from "./native/NativeRow";
import { MOTION_ROLES } from "../theme/motion";
import { useTheme } from "../theme/useTheme";
import type { FormRowProps } from "./FormRow";
import { FormSection } from "./FormSection";
import { ReadOnContext } from "./readOn";
import { RevealSlot } from "./native/RevealSlot";
import { lastRowCount, rememberRowCount } from "./native/rowCounts";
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

/** How many placeholder rows stand for the first page when the shape does not say. */
const SKELETON_ROWS = 2;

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
        cover.covered ? (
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
): ReactElement | null {
  const { read, noun } = props;
  if (read.state === "pending" || (ios && read.loadingMore))
    return <NativeRow key="status" title={reading(noun)} busy />;
  if (read.state === "failed" || (read.failed && !read.loadingMore))
    return (
      <NativeRow
        key="status"
        title={couldNotRead(noun)}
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

/**
 * iOS: the list animates what is inserted or removed in the commit that raises the form's epoch, and that commit re-hosts the
 * cover of a row that stays (the anchor row blinked, INSERT-1). So while the cover of the rows that stay is still up, the
 * rows beyond the placeholders wait, and the placeholders that will leave stay as they are with their cover whole; both
 * change once the cover is gone, in a commit of their own, and only those rows take the insert or the removal.
 */
function useSettling(
  state: r<{
    ios: boolean;
    covered: boolean;
    /** The group drew placeholders while its first page was read. */
    waited: boolean;
    answered: boolean;
    count: number;
    slots: number;
  }>,
) {
  // The cover of a placeholder that is leaving: whole until it goes.
  const whole = useRef(new Animated.Value(1)).current;
  const holding =
    state.ios && state.covered && state.answered && state.count > 0;
  // Android: the placeholders that will not become rows close on the platform's exit and are then taken away.
  const short =
    !state.ios && state.waited && state.answered && state.count < state.slots;
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!short) return undefined;
    const timer = setTimeout(
      () => setClosed(true),
      MOTION_ROLES.duration.closeKept,
    );
    return () => clearTimeout(timer);
  }, [short]);
  const open = holding || (short && !closed);
  return {
    /** How many of the answer's rows are drawn now. */
    shown: holding ? Math.min(state.count, state.slots) : state.count,
    /** How many placeholders still stand for rows that did not come. */
    leaving: open ? Math.max(state.slots - state.count, 0) : 0,
    /** Android: the leaving placeholders are closing. */
    closing: short,
    whole,
  };
}

/**
 * Android: a slot's row closes on the platform's exit when its placeholder will not become a row (a Compose item that is
 * taken away has no exit of its own, so it stays composed, invisible, until it has closed). Every slot is inside one
 * from the first paint, so the one that leaves was composed visible.
 */
function Closing(props: r<{ closing: boolean; children: ReactElement }>) {
  return (
    <AnimatedVisibility
      visible={!props.closing}
      exitTransition={ExitTransition.shrinkVertically().plus(
        ExitTransition.fadeOut(),
      )}
    >
      {props.children}
    </AnimatedVisibility>
  );
}

/** The group's rows: placeholders while the first page is read, then its rows (the first page's in their slots). */
function pagedRows<Item>(
  props: r<PagedSectionProps<Item>>,
  items: readonly r<Item>[],
  plan: r<{
    slots: number;
    cover: CoverFade;
    settling: ReturnType<typeof useSettling>;
    ios: boolean;
    waiting: boolean;
    readsOn: boolean;
  }>,
): ReactElement[] {
  const { skeleton, read } = props;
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
      />
    );
    return plan.ios ? (
      slot
    ) : (
      <Closing
        key={`slot-${String(index)}`}
        closing={settling.closing && index >= items.length}
      >
        {slot}
      </Closing>
    );
  };
  const placeholder =
    (index: number) => (onFrame: (box: ButtonFrame) => void) => (
      <NativeRow
        key={SLOT_ROW}
        {...placeholderRow(skeleton as r<NativeSkeletonShape>, index, onFrame)}
      />
    );
  if (plan.waiting)
    return Array.from({ length: slots }, (_, index) =>
      inSlot(index, placeholder(index)),
    );
  return [
    ...items.slice(0, settling.shown).map((item: r<Item>, index: number) => {
      const drawn = rowOf(props, item, index < slots);
      const row =
        !plan.readsOn || index !== items.length - 1 ? (
          drawn
        ) : (
          <ReadOnContext key={drawn.key} value={read.loadMore}>
            {drawn}
          </ReadOnContext>
        );
      return inSlot(index, () => row);
    }),
    ...Array.from({ length: settling.leaving }, (_, at) =>
      inSlot(items.length + at, placeholder(items.length + at), {
        covered: true,
        opacity: settling.whole,
      }),
    ),
  ];
}

/**
 * A native group read a page at a time from `usePagedRead` (the account's
 * devices, Spaces and chat apps, a Space's members): its rows, then one row
 * for what the read is doing (`statusRow`). On iOS the last row's appearing
 * reads the next page; on Android the person asks with "Show more".
 */
export function PagedSection<Item>(props: r<PagedSectionProps<Item>>) {
  const ios = useTheme().platform === "ios";
  const { read, skeleton } = props;
  const waiting = read.state === "pending" && skeleton !== undefined;
  const cover = useCoverFade(waiting);
  // Try again's spinner is the button's own busy state (never `disabled`, which is "cannot"), by the loader's rule: not
  // before the retry has taken 300 ms, then up at least 500 ms, so a quick answer shows no spinner and none flashes away.
  const retryBusy = useLoaderVisible(read.retrying === true);
  // `r<>` of a type parameter is opaque to TypeScript: each item of `r<{ items: Item[] }>` is an `r<Item>`.
  const items = read.items as readonly r<Item>[];
  const readsOn = ios && read.hasMore && !read.loadingMore && !read.failed;
  // The first page's rows sit in slots that stay the same while the placeholders become the real rows.
  // Fixed for the group's life, from the count it last had: the slots must not change shape when the real count arrives.
  const [slots] = useState(() =>
    skeleton === undefined
      ? 0
      : lastRowCount(skeleton.remember, skeleton.rows ?? SKELETON_ROWS),
  );
  const answered = read.state === "ready" || read.state === "empty";
  const answer = items.length;
  const remember = skeleton?.remember;
  useEffect(() => {
    if (answered) rememberRowCount(remember, answer);
  }, [answered, answer, remember]);
  const waited = useRef(waiting);
  if (waiting) waited.current = true;
  const settling = useSettling({
    ios,
    covered: cover.covered,
    waited: waited.current,
    answered,
    count: items.length,
    slots,
  });
  const rows = pagedRows(props, items, {
    slots,
    cover,
    settling,
    ios,
    waiting,
    readsOn,
  });
  const group = (
    <FormSection
      {...(props.title === undefined ? {} : { title: props.title })}
      {...(props.footer === undefined ? {} : { footer: props.footer })}
    >
      {props.lead === undefined ? null : (
        <NativeRow key="lead" {...props.lead} />
      )}
      {rows}
      {waiting ? null : statusRow(props, ios, retryBusy)}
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
