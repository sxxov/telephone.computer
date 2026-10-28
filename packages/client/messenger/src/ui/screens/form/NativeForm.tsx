import { LazyColumn } from "@expo/ui/jetpack-compose";
import { background, fillMaxSize } from "@expo/ui/jetpack-compose/modifiers";
import { Form, Section, Spacer } from "@expo/ui/swift-ui";
import {
  background as swiftBackground,
  frame,
  listRowBackground,
  listRowInsets,
  listRowSeparator,
  listSectionSpacing,
  scrollContentBackground,
  scrollDismissesKeyboard,
  scrollEdgeEffectStyle,
} from "@expo/ui/swift-ui/modifiers";
import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NativeHost } from "../../primitives/NativeHost";
import { useTheme } from "../../theme/useTheme";
import { SurfaceContext } from "../../primitives/surfaceContext";
import {
  FormInsertsContext,
  useFormInserts,
  useInsertAnimation,
} from "../../lists/native/insertMotion";
import { useFormLevel, type FormLevel } from "../../lists/native/level";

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
  /**
   * The surface ladder's context the form sits in (§0 R-1): a screen, or a
   * modal sheet, whose page is a step up in dark mode. By default the context
   * around it (`SurfaceContext`): a form in a sheet is modal by itself.
   */
  level?: FormLevel;
  /**
   * iOS: the gap between the form's sections, where it must match plain
   * content's (a flow page's blocks are a `section` apart whether they are
   * views or native groups, AD0-72). By default the system's.
   */
  sectionGap?: number;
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
  const container = useFormLevel();
  const level = props.level ?? container;
  // A section that arrives while the form is on screen raises the epoch the iOS list animates its inserts on (`insertMotion`).
  const { inserts, epoch } = useFormInserts();
  const epochMotion = useInsertAnimation(epoch);
  // The page under the groups (§0 R-1, R-2): the ladder's pure grey, not the system's tinted grouped background.
  const page =
    level === "modal"
      ? theme.color.surface.modal.base
      : theme.color.surface.screen.base;
  // Android draws edge to edge: a form with no bottom action under it ends
  // its last row and footer above the navigation bar, not behind it. A
  // bottom action's room (`bottomInset`) already holds the bar's height.
  const navigationBar = props.bottomInset === undefined ? insets.bottom : 0;
  return (
    <SurfaceContext value={{ scope: level, level: "base", fill: page }}>
      <FormInsertsContext value={inserts}>
        <NativeHost
          layout={{
            flex: 1,
            // iOS: the form runs under the floating buttons (ui.md 6.5) and ends with room for them; Android's ends above its action area.
            marginBottom: ios ? 0 : (props.bottomInset ?? 0),
          }}
        >
          {theme.platform === "android" ? (
            <LazyColumn
              verticalArrangement={{ spacedBy: theme.layout.segmentGap }}
              contentPadding={{
                start: theme.spacing[4],
                end: theme.spacing[4],
                // Each section also opens with its own group gap; a first-run intro counts on these 8 dp.
                top: theme.spacing[2],
                bottom: theme.spacing[6] + navigationBar,
              }}
              modifiers={[
                fillMaxSize(),
                // A grouped screen's route leaves its page to the form; an ordinary one paints it itself, the same base.
                ...(props.grouped === true || level === "modal"
                  ? [background(page)]
                  : []),
              ]}
            >
              {props.children}
            </LazyColumn>
          ) : (
            <Form
              modifiers={[
                scrollContentBackground("hidden"),
                swiftBackground(page),
                scrollEdgeEffectStyle("soft", "top"),
                // A form's keyboard goes with a drag of the form, as in the system's own forms: a number pad has no return key.
                scrollDismissesKeyboard("interactively"),
                ...epochMotion,
                ...(props.sectionGap === undefined
                  ? []
                  : [listSectionSpacing(props.sectionGap)]),
              ]}
            >
              {props.children}
              {props.bottomInset !== undefined && (
                <FormEndRoom height={props.bottomInset} />
              )}
            </Form>
          )}
        </NativeHost>
      </FormInsertsContext>
    </SurfaceContext>
  );
}
