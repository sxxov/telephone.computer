import { SurfaceContext } from "../primitives/surfaceContext";
import { useTheme } from "../theme/useTheme";
import { HeaderBar } from "./header/HeaderBar";
import { HeaderContent } from "./header/HeaderContent";
import { useHeaderState } from "./header/state";
import type { ScreenHeaderProps } from "./header/types";
import { pageColor, pageSurface } from "./surfaces";

export type { ScreenHeaderProps } from "./header/types";

/** The tone the header stands on: the page tone (the default), or a list's plain page (the chats, as `ListScreen`'s `plain`). */
type ScreenHeaderSurface = { surface?: "plain" | "page" };

/**
 * The one header stack, on both platforms: bar, large title, search, pills,
 * then content, with the header roles between them (RFC §5.4, §7.9; UL-07's
 * measured header: the search 16 under the title's baseline, the content 10
 * under the search). iOS: the native-stack bar with the system's large title
 * and its chevron-only back (§0 R-8), the bar's own search stacked under the
 * title (§0 R-6), and the pills as the content's first block (§0 R-7).
 * Android: the native-stack toolbar (back, predictive back, actions) with the
 * large title drawn in content in `screenTitle`, the 48 dp search field under
 * it and the pills under that; the toolbar takes the title once it has
 * scrolled under it, which a template that scrolls tells it. Search is in
 * the stack only, never a second icon in the bar (R3-17). While search is
 * active the title and the pills give way to the results.
 *
 * Alone it draws in place, at the top of a screen's content on the page
 * tone, or on a list's plain page (`surface`); the templates (`ListScreen`,
 * `FormScreen`) place it themselves.
 */
export function ScreenHeader(
  props: r<ScreenHeaderProps & ScreenHeaderSurface>,
) {
  const theme = useTheme();
  const { surface = "page", ...header } = props;
  const state = useHeaderState(header);
  return (
    <SurfaceContext value={pageSurface(theme, surface)}>
      <HeaderBar
        header={header}
        state={state}
        page={pageColor(theme, surface)}
      />
      <HeaderContent header={header} state={state} />
    </SurfaceContext>
  );
}
