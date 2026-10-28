import * as SplashScreen from "expo-splash-screen";
import { SPLASH_FIRST_ROUTE_WAIT_MS } from "../limits";

/**
 * Keeps the splash up until `ready` settles, then hides it. Call it once, at
 * module scope in the root layout: expo-router asks the splash to stay up only
 * after its entry has run, so a hold taken here is in place first and the
 * router's own hide waits for it. A failure of `ready` is reported and the
 * splash hides anyway, so the app never waits on a font it cannot load.
 */
export async function holdSplashUntil(
  ready: Promise<unknown>,
  report: (error: unknown) => void,
): Promise<void> {
  // Called before the first await, so the hold is taken synchronously.
  void SplashScreen.preventAutoHideAsync();
  try {
    await ready;
  } catch (error: unknown) {
    report(error);
  }
  await SplashScreen.hideAsync();
}

let routeShown: () => void = () => undefined;
const firstRoute = new Promise<void>((resolve) => {
  routeShown = resolve;
});

/**
 * The first route is on screen: its shell has committed and a frame has been drawn since. The splash may hide.
 * Called once per focus of a route; only the first does anything.
 */
export function firstRouteShown(): void {
  requestAnimationFrame(() => requestAnimationFrame(() => routeShown()));
}

/** The first route's showing, or the end of the wait: whichever comes first, so the splash never stays for good. */
export function firstRouteOrTimeout(): Promise<void> {
  return Promise.race([
    firstRoute,
    new Promise<void>((resolve) =>
      setTimeout(resolve, SPLASH_FIRST_ROUTE_WAIT_MS),
    ),
  ]);
}
