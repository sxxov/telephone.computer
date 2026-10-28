import * as SplashScreen from "expo-splash-screen";
import { SPLASH_FADE_MS, SPLASH_FIRST_ROUTE_WAIT_MS } from "../limits";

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
  // Called before the first await, so the hold is taken synchronously. The splash fades out over the first page, which is
  // already in its place under it (iOS; Android's system splash has its own exit).
  SplashScreen.setOptions({ duration: SPLASH_FADE_MS, fade: true });
  void SplashScreen.preventAutoHideAsync();
  try {
    await ready;
  } catch (error: unknown) {
    report(error);
  }
  await SplashScreen.hideAsync();
}

let routeShown: () => void = () => undefined;
let launching = true;
const firstRoute = new Promise<void>((resolve) => {
  routeShown = resolve;
});

/** Whether the app is still on its way to its first page: that page is placed, not pushed (no slide-in over the splash). */
export function isLaunching(): boolean {
  return launching;
}

/**
 * The first route is on screen: its shell has committed and a frame has been drawn since. The splash may hide.
 * Called once per focus of a route; only the first does anything.
 */
export function firstRouteShown(): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      launching = false;
      routeShown();
    }),
  );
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
