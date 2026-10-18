import { LazyColumn } from "@expo/ui/jetpack-compose";
import { fillMaxSize } from "@expo/ui/jetpack-compose/modifiers";
import { Form } from "@expo/ui/swift-ui";
import type { ReactNode } from "react";
import { NativeHost } from "../components/NativeHost";
import { LIST } from "../theme/expressive";
import { useTheme } from "../theme/useTheme";

export type FormScreenProps = {
  /** `FormSection`s: the form's own scroll view lays them out. */
  children: ReactNode;
  /** The room under the form that a bottom action takes: the form ends above it. */
  bottomInset?: number;
};

/**
 * The body of a native form screen (C132): SwiftUI's `Form` in a host on iOS,
 * Jetpack Compose's `LazyColumn` of Material 3 list items on Android. The form
 * is its own scroll view and draws its rows lazily, so a long list costs only
 * the rows on screen.
 */
export function FormScreen(props: r<FormScreenProps>) {
  const theme = useTheme();
  return (
    <NativeHost layout={{ flex: 1, marginBottom: props.bottomInset ?? 0 }}>
      {theme.platform === "android" ? (
        <LazyColumn
          verticalArrangement={{ spacedBy: LIST.gap }}
          contentPadding={{
            start: theme.space.lg,
            end: theme.space.lg,
            // Each section also opens with its own group gap; a first-run intro counts on these 8 dp.
            top: theme.space.sm,
            bottom: theme.space.xxl,
          }}
          modifiers={[fillMaxSize()]}
        >
          {props.children}
        </LazyColumn>
      ) : (
        <Form>{props.children}</Form>
      )}
    </NativeHost>
  );
}
