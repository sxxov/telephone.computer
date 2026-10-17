import { useEffect, useRef, type ReactNode } from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";
import { HIDDEN } from "../../../ui/components/a11y";
import { useTheme } from "../../../ui/theme/useTheme";

export type PagerProps = {
  /** The current page, from 0. */
  page: number;
  /** One element for each page, in order. */
  pages: readonly ReactNode[];
  /** The page the person swiped to. */
  onPageChange: (page: number) => void;
};

/**
 * A short pager: pages side by side in a paging scroll view, each as wide as
 * the screen, which the person swipes between. The page indicator is
 * the caller's (PageDots) and moves it by changing `page`, which scrolls here.
 * The page out of view is hidden from screen readers, so they read one page at
 * a time. It reaches the screen's edges whatever padding its parent has.
 */
export function Pager(props: r<PagerProps>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const scroller = useRef<ScrollView | null>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ x: props.page * width, animated: true });
  }, [props.page, width]);
  const settled = (
    event: r<{ nativeEvent: { contentOffset: { x: number } } }>,
  ) => {
    const page = Math.round(event.nativeEvent.contentOffset.x / width);
    if (page !== props.page) props.onPageChange(page);
  };
  return (
    <ScrollView
      ref={scroller}
      horizontal
      pagingEnabled
      showsHorizontalScrollIndicator={false}
      onMomentumScrollEnd={settled}
      style={{ marginHorizontal: -theme.space.xl }}
    >
      {props.pages.map((page, index: number) => (
        <View
          key={index}
          {...(index === props.page ? {} : HIDDEN)}
          style={{ width, paddingHorizontal: theme.space.xl }}
        >
          {page}
        </View>
      ))}
    </ScrollView>
  );
}
