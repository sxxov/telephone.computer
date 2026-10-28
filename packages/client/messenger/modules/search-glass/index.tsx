import { requireOptionalNativeModule } from "expo";

/** What the native module offers: `apply` gives the stacked search field the system glass and says how many fields have it. */
type SearchGlassModule = { apply?: () => Promise<number> };

/**
 * Asks the app's own Expo module (iOS only, UL-72) to draw the navigation bar's stacked search field as the system's
 * Liquid Glass capsule, as the fields in sheets and pickers are (C147). A dev client built before the module was added
 * has none: the field then keeps the system's flat fill and nothing else changes. The lookup does not throw; a failed
 * call is handed to `onError`, never lost.
 */
export function applySearchGlass(onError: (error: unknown) => void): void {
  const native = requireOptionalNativeModule<SearchGlassModule>("SearchGlass");
  void native?.apply?.().catch(onError);
}
