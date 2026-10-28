import { useRef, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../primitives/Text";
import { SurfaceContext } from "../primitives/surfaceContext";
import { pageSurface } from "../screens/surfaces";
import { useTheme } from "../theme/useTheme";

/** What a demo passes to a press it does not act on. */
export const NOTHING = () => undefined;

/** One variant or state of a component, named above its drawing, so a capture says what each one is. */
export function Variant(props: r<{ name: string; children: ReactNode }>) {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.spacing[1] }}>
      <Text textStyle="caption" tone="secondary">
        {props.name}
      </Text>
      {props.children}
    </View>
  );
}

/** A page's variants, one under another. */
export function Variants(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  return <View style={{ gap: theme.spacing[4] }}>{props.children}</View>;
}

/** A bar runs edge to edge on a screen: the demo undoes the page's side padding around it. */
export function Bleed(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  return (
    <View style={{ marginHorizontal: -theme.spacing[4] }}>
      {props.children}
    </View>
  );
}

/**
 * What lives on a grouped page (a choice card), inside a page that is not one: the grouped page tone edge to edge under
 * the page's side padding, publishing it as the surface, so a raised card is lighter than the page holding it.
 */
export function OnGroupedPage(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  const surface = pageSurface(theme, "page");
  return (
    <SurfaceContext value={surface}>
      <View
        style={{
          marginHorizontal: -theme.spacing[4],
          padding: theme.spacing[4],
          gap: theme.spacing[3],
          backgroundColor: surface.fill ?? undefined,
        }}
      >
        {props.children}
      </View>
    </SurfaceContext>
  );
}

/** Drawings side by side, wrapping onto the next line. */
export function Cluster(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: theme.spacing[3],
      }}
    >
      {props.children}
    </View>
  );
}

/** A line under a variant that says what the platform does with it, for a component one platform leaves out. */
export function Note(props: r<{ children: string }>) {
  return (
    <Text textStyle="caption" tone="secondary">
      {props.children}
    </Text>
  );
}

/**
 * The scroll view a page's content sits in: it starts below the bar, scrolls
 * under it, and leaves room at the end for what a page floats over its content.
 * `offset` starts it that far down, for a capture of a long page's second part.
 * It publishes the plain page it sits on (`SurfaceContext`), so an avatar's
 * ring, a badge's cut-out and a raised group resolve against the fill shown.
 */
export function PageScroll(
  props: r<{
    children: ReactNode;
    floating?: number;
    offset?: number;
    /** The page is a grouped page (the page tone under raised groups), edge to edge, not the plain page. */
    grouped?: boolean;
  }>,
) {
  const theme = useTheme();
  const surface = pageSurface(theme, props.grouped === true ? "page" : "plain");
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollView>(null);
  const placed = useRef(false);
  const offset = props.offset ?? 0;
  return (
    <SurfaceContext value={surface}>
      <ScrollView
        ref={scroll}
        style={{ backgroundColor: surface.fill ?? undefined }}
        contentInsetAdjustmentBehavior="automatic"
        onContentSizeChange={() => {
          // Content has a height only once laid out, so the first size change places it.
          if (placed.current || offset === 0) return;
          placed.current = true;
          scroll.current?.scrollTo({ y: offset, animated: false });
        }}
        contentContainerStyle={{
          padding: theme.spacing[4],
          paddingBottom:
            theme.spacing[8] + insets.bottom + (props.floating ?? 0),
        }}
      >
        {props.children}
      </ScrollView>
    </SurfaceContext>
  );
}
