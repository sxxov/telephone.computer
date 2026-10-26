/** Props that take a decorative view out of the accessibility tree. */
export const HIDDEN = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;
