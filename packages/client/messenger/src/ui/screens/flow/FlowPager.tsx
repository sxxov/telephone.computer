import { useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";
import { HIDDEN } from "../../primitives/a11y";
import { actionFade } from "../../controls/ActionArea";
import { useActionAreaInset } from "../../controls/actionInset";
import { PageDots } from "../../feedback/PageDots";
import { screenMargin } from "../../theme/layout";
import { useTheme } from "../../theme/useTheme";

/** One page of a paged flow page: its own words and picture under the shared title. */
export type FlowPageItem = { subtitle: string; illustration?: ReactElement };

/** Pages the person swipes through, the page shown, and where a swipe or a dot goes. */
export type FlowPages = {
  items: readonly FlowPageItem[];
  /** The page shown, from 0. */
  current: number;
  onChange: (page: number) => void;
};

type ScrollEnd = r<{ nativeEvent: { contentOffset: { x: number } } }>;

/**
 * The pages side by side in a paging scroll view, each the window's width
 * with the page's margins inside it, so a swipe moves a whole page and the
 * words stay where a single page's sit. The page out of view is hidden from
 * screen readers, which read one page at a time. A change of `current` (a
 * dot, the button) scrolls to it; only the person's own swipe reports where
 * it settled, so the scroll to a new page never reports the page it left.
 */
export function FlowPager(
  props: r<{ pages: FlowPages; render: (item: r<FlowPageItem>) => ReactNode }>,
) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const margin = screenMargin(theme.layout.screenMargins, width).list;
  const scroller = useRef<ScrollView | null>(null);
  const swiped = useRef(false);
  const { current, onChange, items } = props.pages;
  useEffect(() => {
    scroller.current?.scrollTo({ x: current * width, animated: true });
  }, [current, width]);
  const settled = (event: ScrollEnd) => {
    if (!swiped.current) return;
    swiped.current = false;
    const page = Math.round(event.nativeEvent.contentOffset.x / width);
    if (page !== current) onChange(page);
  };
  return (
    <ScrollView
      ref={scroller}
      horizontal
      pagingEnabled
      // iOS: the pages hang from the page's own scroll view, which alone takes the bar's inset; the pager never
      // adjusts for the bar itself, so a bar presented lower (in a sheet) moves the words with the title (AD0-81).
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      showsHorizontalScrollIndicator={false}
      onScrollBeginDrag={() => {
        swiped.current = true;
      }}
      onMomentumScrollEnd={settled}
      style={{ marginHorizontal: -margin }}
    >
      {items.map((item: r<FlowPageItem>, index: number) => (
        <View
          key={item.subtitle}
          {...(index === current ? {} : HIDDEN)}
          style={{ width, paddingHorizontal: margin }}
        >
          {props.render(item)}
        </View>
      ))}
    </ScrollView>
  );
}

/**
 * The page indicator, just above the action area (ui.md 1.4), whatever the
 * content's length: the area's room less its fade, which the indicator rests
 * over the top of.
 */
export function FlowDots(props: r<{ pages: FlowPages }>) {
  const theme = useTheme();
  const area = Math.max(0, useActionAreaInset() - actionFade(theme));
  const { items, current, onChange } = props.pages;
  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: area,
        alignItems: "center",
      }}
    >
      <PageDots count={items.length} selected={current} onChange={onChange} />
    </View>
  );
}
