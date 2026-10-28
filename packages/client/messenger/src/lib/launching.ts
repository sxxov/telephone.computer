let launching = true;

/** Whether the app is still on its way to its first page: that page is placed, not pushed (no slide-in over the splash). */
export function isLaunching(): boolean {
  return launching;
}

/** The first page has been drawn: from now on pages are pushed as usual. Called once, by the splash's first-route hand-off. */
export function endLaunch(): void {
  launching = false;
}
