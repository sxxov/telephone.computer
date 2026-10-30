/**
 * The layout animations of `react-native-reanimated` as inert stand-ins: a builder whose chain methods return itself and
 * records what it was given, so a test sees which transition a list's rows asked for. Shared by the reanimated stand-ins
 * (a module's stand-in cannot gain an export once something has imported it, so each is written out whole where it is used).
 */
type Chain = Record<string, unknown> & { calls: [string, unknown][] };

function builder(name: string): Chain {
  const chain: Chain = { name, calls: [] };
  for (const method of [
    "springify",
    "stiffness",
    "damping",
    "mass",
    "duration",
    "delay",
  ])
    chain[method] = (value?: unknown) => {
      chain.calls.push([method, value]);
      return chain;
    };
  return chain;
}

export const layoutAnimations = {
  LinearTransition: builder("LinearTransition"),
  FadeIn: builder("FadeIn"),
  FadeOut: builder("FadeOut"),
  // The wrapper that skips a subtree's entering and exiting animations on its first mount.
  LayoutAnimationConfig: "LayoutAnimationConfig",
};

/**
 * `Animated.FlatList` as a stand-in that holds what the list would draw: a host element named "FlatList" carrying the props it
 * was given, with its header, each item's row (or its empty state) and its footer as children, so a test reads the props and the words.
 */
type ListProps = r<{
  data?: readonly unknown[] | null;
  renderItem?: (info: r<{ item: unknown; index: number }>) => unknown;
  ListHeaderComponent?: unknown;
  ListEmptyComponent?: unknown;
  ListFooterComponent?: unknown;
}>;

export function animatedFlatList(props: ListProps) {
  const data = props.data ?? [];
  const rows =
    data.length === 0
      ? [props.ListEmptyComponent ?? null]
      : data.map((item: unknown, index: number) =>
          props.renderItem?.({ item, index }),
        );
  return {
    type: "FlatList",
    props: {
      ...props,
      children: [
        props.ListHeaderComponent ?? null,
        ...rows,
        props.ListFooterComponent ?? null,
      ],
    },
  };
}
