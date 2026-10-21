import { Stack as Router } from "expo-router";
import { useEffect, useState, type ReactElement } from "react";
import { barTakeover } from "./barTakeover";

type TitleView = r<ReactElement> | undefined;

/** The title view the bar draws, and the places that draw it. */
type Title = {
  /** The view given last. */
  view: () => TitleView;
  /** Takes the view the screen renders with; it is drawn from the next read. */
  hold: (view: TitleView) => void;
  /** Tells every place to draw the view held. */
  tell: () => void;
  /** Listens for a view to draw; returns how to stop. */
  watch: (listener: (view: TitleView) => void) => () => void;
};

function newTitle(): Title {
  let held: TitleView;
  const listeners = new Set<(view: TitleView) => void>();
  return {
    view: () => held,
    hold: (view: TitleView) => {
      held = view;
    },
    tell: () => {
      for (const listener of listeners) listener(held);
    },
    watch: (listener: (view: TitleView) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * The bar's title place: it draws whatever view the screen gave last, and
 * draws it again by itself when the screen gives another, so the navigator
 * is told about the title once and its options never change.
 */
function TitlePlace(props: r<{ title: Title }>) {
  const { title } = props;
  const [view, setView] = useState(title.view());
  useEffect(() => {
    const stop = title.watch(setView);
    // The screen may have given another view since this was drawn.
    setView(title.view());
    return stop;
  }, [title]);
  // React reads the element and never writes it; `r<>` only marks it readonly here.
  return (view as ReactElement | undefined) ?? null;
}

/** The screen's options for a title place: the place, with back; the navigator is told once, and again after each takeover. */
function titleOptions(title: r<Title>) {
  return {
    headerTitle: () => <TitlePlace title={title} />,
    headerBackVisible: true,
    gestureEnabled: true,
  };
}

/** The screen's options for a title place, made again each time a takeover ends. */
function useTitleOptions(title: r<Title>) {
  const [options, setOptions] = useState(() => titleOptions(title));
  useEffect(() => {
    // A new object for each takeover's end, so the navigator is told again.
    const reclaim = () => setOptions(titleOptions(title));
    const stop = barTakeover.watch(reclaim);
    return stop;
  }, [title]);
  return options;
}

/**
 * A view in the bar's title place, in place of the route's title (the
 * conversation's chat title, ui.md 3.2): the route's `headerTitle`, set once
 * for the screen it is rendered in, which keeps the rest of the route's
 * options. Null until a view is given, and the route's own title shows
 * meanwhile. The view is a kit component; it is drawn again whenever the
 * screen renders with a new one. After selection mode's bar goes, the title
 * and back are set again (`barTakeover`).
 */
export function useBarTitle(view: TitleView): ReactElement | null {
  const [title] = useState(newTitle);
  const options = useTitleOptions(title);
  title.hold(view);
  useEffect(() => {
    title.tell();
  });
  return view === undefined ? null : <Router.Screen options={options} />;
}
