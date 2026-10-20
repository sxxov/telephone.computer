/** The two platforms the app runs on. */
export type PlatformName = "ios" | "android";

/**
 * The text (or value) a platform says: `platformText({ ios: "in the App Store",
 * android: "in Google Play" }, platform)`. The platform is passed in, so logic
 * that has no theme to ask can still be tested for both.
 */
export function platformText<T>(
  texts: r<{ ios: T; android: T }>,
  platform: PlatformName,
): T {
  return texts[platform] as T;
}
