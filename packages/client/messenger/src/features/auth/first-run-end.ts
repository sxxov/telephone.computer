/** The navigator, as far as ending the first run reads it: the stack's own actions. */
type Dispatching = {
  dispatch: (action: r<{ type: string; payload?: object }>) => void;
};

/**
 * The first run ends with Chats as the only page of the stack. Its pages are screens of the app's one stack, so a
 * replace of the last would leave the others under Chats, one swipe back from "How It Works"; a reset leaves none.
 */
export function chatsOnly(navigation: r<Dispatching>): void {
  navigation.dispatch({
    type: "RESET",
    payload: { index: 0, routes: [{ name: "chats/index" }] },
  });
}
