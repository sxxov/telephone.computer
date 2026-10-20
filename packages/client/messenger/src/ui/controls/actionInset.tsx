import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

type InsetScope = { height: number; report: (height: number) => void };

const ActionInsetContext = createContext<InsetScope | null>(null);

/**
 * Where an `ActionArea` gives the content above it its inset: a screen's
 * scrolling content and its action area sit inside one scope (a screen
 * template sets it), the area reports the room it takes, and the content
 * reads it (`useActionAreaInset`), so no screen measures or adds heights.
 */
export function ActionAreaScope(props: r<{ children: ReactNode }>) {
  const [height, setHeight] = useState(0);
  return (
    <ActionInsetContext value={{ height, report: setHeight }}>
      {props.children}
    </ActionInsetContext>
  );
}

/** The bottom padding scrolled content needs so its end clears the screen's action area; 0 without one. */
export function useActionAreaInset(): number {
  return useContext(ActionInsetContext)?.height ?? 0;
}

/**
 * The area's side of the scope: a function that reports the room the area
 * takes, measured from its layout, and that gives it back when the area goes.
 */
export function useInsetReport(): (height: number) => void {
  const scope = useContext(ActionInsetContext);
  const report = scope?.report;
  useEffect(() => () => report?.(0), [report]);
  return (height: number) => report?.(height);
}
