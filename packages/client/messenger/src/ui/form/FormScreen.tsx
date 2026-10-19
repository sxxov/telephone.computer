import { LazyColumn } from "@expo/ui/jetpack-compose";
import { background, fillMaxSize } from "@expo/ui/jetpack-compose/modifiers";
import { Form, Section, Spacer } from "@expo/ui/swift-ui";
import {
  frame,
  listRowBackground,
  listRowInsets,
  listRowSeparator,
} from "@expo/ui/swift-ui/modifiers";
import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NativeHost } from "../components/NativeHost";
import { LIST } from "../theme/expressive";
import { ListLookProvider, listSurfaceOf } from "../theme/surface";
import { useTheme } from "../theme/useTheme";

export type FormScreenProps = {
  /** `FormSection`s: the form's own scroll view lays them out. */
  children: ReactNode;
  /** The room under the form that a bottom action takes: the form ends above it. */
  bottomInset?: number;
  /**
   * Android: Google's Settings look (DR-08), for a screen that is a list of
   * settings: the page in surfaceContainer and the segments lighter than it,
   * so grey avatars and icon containers read on them. Pair it with the
   * route's `useBar().grouped`, which gives the top app bar the same colour.
   * iOS keeps its inset grouped form either way.
   */
  grouped?: boolean;
};

/**
 * iOS: the room at the end of a form under floating buttons, so its last row
 * scrolls clear of them: an empty section with no card and no separator.
 */
function FormEndRoom(props: r<{ height: number }>) {
  return (
    <Section>
      <Spacer
        modifiers={[
          frame({ height: props.height }),
          listRowBackground("clear"),
          listRowSeparator("hidden"),
          listRowInsets(NO_INSETS),
        ]}
      />
    </Section>
  );
}

/** The room's row takes no insets. */
const NO_INSETS = { top: 0, leading: 0, bottom: 0, trailing: 0 } as const;

/**
 * The body of a native form screen (C132): SwiftUI's `Form` in a host on iOS,
 * Jetpack Compose's `LazyColumn` of Material 3 list items on Android. The form
 * is its own scroll view and draws its rows lazily, so a long list costs only
 * the rows on screen.
 */
export function FormScreen(props: r<FormScreenProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const ios = theme.platform === "ios";
  const look = props.grouped === true ? "grouped" : "page";
  // Android draws edge to edge: a form with no bottom action under it ends
  // its last row and footer above the navigation bar, not behind it. A
  // bottom action's room (`bottomInset`) already holds the bar's height.
  const navigationBar = props.bottomInset === undefined ? insets.bottom : 0;
  return (
    <ListLookProvider look={look}>
      <NativeHost
        layout={{
          flex: 1,
          // iOS: the form runs under the floating buttons (ui.md 6.5) and ends with room for them; Android's ends above its action area.
          marginBottom: ios ? 0 : (props.bottomInset ?? 0),
        }}
      >
        {theme.platform === "android" ? (
          <LazyColumn
            verticalArrangement={{ spacedBy: LIST.gap }}
            contentPadding={{
              start: theme.space.lg,
              end: theme.space.lg,
              // Each section also opens with its own group gap; a first-run intro counts on these 8 dp.
              top: theme.space.sm,
              bottom: theme.space.xxl + navigationBar,
            }}
            modifiers={[
              fillMaxSize(),
              ...(look === "grouped"
                ? [background(listSurfaceOf(theme, look).page)]
                : []),
            ]}
          >
            {props.children}
          </LazyColumn>
        ) : (
          <Form>
            {props.children}
            {props.bottomInset !== undefined && (
              <FormEndRoom height={props.bottomInset} />
            )}
          </Form>
        )}
      </NativeHost>
    </ListLookProvider>
  );
}
