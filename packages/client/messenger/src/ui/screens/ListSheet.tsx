import type { ReactNode } from "react";
import { View } from "react-native";
import { resolveSurface, SurfaceContext } from "../primitives/surfaceContext";
import { useTheme } from "../theme/useTheme";
import { pageSurface } from "./surfaces";

/**
 * Android's chat list container (DR-16, kept by the owner, RFC §11): under
 * the header on the page tone, one raised container with the extra large top
 * corners holds the rows and runs to the bottom edge. The one drawing of it:
 * `ListScreen` fills the page with it (`fill`), and the catalogue's header
 * page draws the same container round its few rows (AD3-2).
 */
export function ListSheet(props: r<{ children: ReactNode; fill?: boolean }>) {
  const theme = useTheme();
  const raised = resolveSurface(
    theme,
    pageSurface(theme, "plain"),
    "raised",
    undefined,
  );
  const corner = theme.radius.sheet;
  return (
    <SurfaceContext value={raised}>
      <View
        style={{
          ...(props.fill === true ? { flex: 1 } : {}),
          backgroundColor: raised.fill,
          borderTopLeftRadius: corner,
          borderTopRightRadius: corner,
          overflow: "hidden",
        }}
      >
        {props.children}
      </View>
    </SurfaceContext>
  );
}
