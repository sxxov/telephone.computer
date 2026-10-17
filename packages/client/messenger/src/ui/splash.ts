import * as SplashScreen from "expo-splash-screen";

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
