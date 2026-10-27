import { useContext, type ReactNode } from "react";
import {
  resolveSurface,
  SurfaceContext,
} from "../../primitives/surfaceContext";
import { useTheme } from "../../theme/useTheme";

/**
 * A native row's picture (the row itself is drawn by SwiftUI or Compose, in
 * its group's raised step): it is told which surface it sits on, so the
 * avatar's badge is ringed in the group's colour, not the page's (N3). `Row`
 * does the same for its contents (`RowFrame`).
 */
export function OnGroup(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  const container = useContext(SurfaceContext);
  return (
    <SurfaceContext
      value={resolveSurface(theme, container, "raised", undefined)}
    >
      {props.children}
    </SurfaceContext>
  );
}
