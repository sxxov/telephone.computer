import { Stack as Router } from "expo-router";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Logo } from "../components/Logo";
import { SurfaceContext } from "../primitives/surfaceContext";
import { PATTERN_ROLES } from "../theme/patterns";
import { useTheme } from "../theme/useTheme";
import { pageColor, pageSurface } from "./surfaces";

export type BrandPageProps = {
  /** What sits at the page's foot, under the lockup: the sign-in buttons. */
  children: ReactNode;
};

/**
 * The welcome page's template (C137): no bar, the brand lockup in the middle
 * of the page, and the page's one block (the sign-in buttons and the terms
 * line) at its foot, inside the page's margins and clear of the home
 * indicator and the navigation bar, on the page's own colour.
 */
export function BrandPage(props: r<BrandPageProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const page = pageColor(theme, "page");
  const edge = theme.layout.actionArea;
  return (
    <SurfaceContext value={pageSurface(theme, "page")}>
      <Router.Screen options={{ headerShown: false }} />
      <View style={{ flex: 1, backgroundColor: page }}>
        <View
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            paddingTop: insets.top,
          }}
        >
          <Logo variant="lockup" size={PATTERN_ROLES.lockup} />
        </View>
        <View
          style={{
            paddingHorizontal: edge,
            paddingTop: edge,
            paddingBottom: insets.bottom + edge,
          }}
        >
          {props.children}
        </View>
      </View>
    </SurfaceContext>
  );
}
