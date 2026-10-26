import {
  Alert,
  Button as SwiftButton,
  Host,
  Spacer,
  Text as SwiftText,
} from "@expo/ui/swift-ui";
import { disabled as disabledModifier } from "@expo/ui/swift-ui/modifiers";
import { useEffect, useRef } from "react";
import { systemTimers, type Timers } from "../../../timers";
import { useTheme } from "../../theme/useTheme";
import { DismissGuard } from "./confirmGuard";
import type { ConfirmDialogAction, ConfirmDialogProps } from "./ConfirmDialog";

/**
 * The host of a native alert or action sheet: a point of no size that takes no
 * touches. The system presents the dialog over the whole screen, so the host
 * only has to be in the tree.
 */
const DIALOG_HOST = { position: "absolute", width: 1, height: 1 } as const;

/**
 * The system confirmation on iOS: the system alert from `@expo/ui`, centred on
 * the screen, with a destructive action in the destructive role and Cancel
 * (ui.md 6.7). iOS 26 draws a confirmation dialog as a popover anchored to its
 * trigger, which here is the dialog's one-point host, so it pointed at the
 * bar's back button instead of the row that asked (DR-09); an alert needs no
 * anchor. It is declarative: `isPresented` follows `visible`. Cancel is the system's cancel
 * button, which also answers a tap outside the sheet. A closing that no button
 * caused is a cancel too, and the guard reports it once (`DismissGuard`),
 * which waits on `timers`: the system's, unless a test passes its own clock.
 */
export function IosConfirm(props: r<ConfirmDialogProps & { timers?: Timers }>) {
  const theme = useTheme();
  const latest = useRef(props);
  latest.current = props;
  const guard = useRef<DismissGuard | null>(null);
  guard.current ??= new DismissGuard(props.timers ?? systemTimers, () =>
    latest.current.onCancel(),
  );
  const current = guard.current;
  useEffect(() => {
    if (props.visible) current.reset();
  }, [props.visible, current]);
  useEffect(() => () => current.dispose(), [current]);

  const choose = (action: r<ConfirmDialogAction>) => () => {
    current.chose();
    action.onPress();
  };
  const buttons = (
    <>
      {props.actions.map((action: r<ConfirmDialogAction>) => (
        <SwiftButton
          key={action.label}
          label={action.label}
          {...(action.tone === "destructive"
            ? { role: "destructive" as const }
            : {})}
          onPress={choose(action)}
          modifiers={[disabledModifier(action.disabled === true)]}
        />
      ))}
      <SwiftButton
        label={props.cancelLabel ?? "Cancel"}
        role="cancel"
        onPress={choose({ label: "Cancel", onPress: props.onCancel })}
      />
    </>
  );
  const message = props.message;
  const common = {
    title: props.title,
    isPresented: props.visible,
    onIsPresentedChange: (open: boolean) => {
      if (!open) current.dismissed();
    },
  };
  return (
    <Host
      colorScheme={theme.scheme}
      seedColor={theme.seed}
      pointerEvents="none"
      style={DIALOG_HOST}
    >
      <Alert {...common}>
        <Alert.Trigger>
          <Spacer />
        </Alert.Trigger>
        <Alert.Actions>{buttons}</Alert.Actions>
        {message !== undefined && (
          <Alert.Message>
            <SwiftText>{message}</SwiftText>
          </Alert.Message>
        )}
      </Alert>
    </Host>
  );
}
