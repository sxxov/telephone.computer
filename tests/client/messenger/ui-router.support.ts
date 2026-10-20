// expo-router's stack: each part draws one host element named for it
// ("Stack.Screen", "Stack.Toolbar.Button"), so a test reads the options a
// screen sets and the bar items it declares. Both are only data for the
// navigator, which draws the real bar.
const stackPart = (type: string) => (props: r<Record<string, unknown>>) => ({
  type,
  props,
});
export const Stack = Object.assign(stackPart("Stack"), {
  Screen: stackPart("Stack.Screen"),
  Title: stackPart("Stack.Title"),
  SearchBar: stackPart("Stack.SearchBar"),
  Toolbar: Object.assign(stackPart("Stack.Toolbar"), {
    Button: stackPart("Stack.Toolbar.Button"),
    Menu: stackPart("Stack.Toolbar.Menu"),
    MenuAction: stackPart("Stack.Toolbar.MenuAction"),
    View: stackPart("Stack.Toolbar.View"),
    Badge: stackPart("Stack.Toolbar.Badge"),
    Spacer: stackPart("Stack.Toolbar.Spacer"),
  }),
});

/** A route the app pushes: a path, or a typed href with its params. */
export type Href =
  string | r<{ pathname: string; params: Record<string, string> }>;

/** The path a typed href opens: `{ pathname: "/a/[id]", params: { id: "7" } }` is "/a/7". */
export const hrefPath = (href: Href): string =>
  typeof href === "string"
    ? href
    : href.pathname.replace(
        /\[(\w+)\]/g,
        (_, key: string) => href.params[key] ?? "",
      );
