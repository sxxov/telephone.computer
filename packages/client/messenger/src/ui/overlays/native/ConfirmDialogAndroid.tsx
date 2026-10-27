import {
  AlertDialog,
  Column,
  FlowRow,
  Host,
  Shape,
  Text as ComposeText,
  TextButton,
  TextField,
  useNativeState,
  type TextFieldColors,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { textFieldColors } from "../../fields/colors";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { NATIVE_ANCHOR } from "../../theme/sizes";
import { useTheme } from "../../theme/useTheme";
import { androidColor } from "../../primitives/nativeModifiers";
import type {
  ConfirmDialogAction,
  ConfirmDialogField,
  ConfirmDialogProps,
} from "./ConfirmDialog";

/**
 * The dialog field's colours: the kit's text field (`textFieldColors`) on the
 * modal's inset tone, a flat fill with no line under it at rest or in focus;
 * focus shows in the caret and the label (AD1-21).
 */
function dialogFieldColors(theme: r<Theme>): TextFieldColors {
  const inset = theme.color.surface.modal.inset;
  const clear = "transparent";
  return {
    ...textFieldColors(theme),
    focusedContainerColor: inset,
    unfocusedContainerColor: inset,
    disabledContainerColor: inset,
    errorContainerColor: inset,
    focusedLabelColor: theme.color.text.primary,
    focusedIndicatorColor: clear,
  };
}

/** The text field of a dialog that asks for text: Material's `TextField` in the kit's field look, which keeps its own text and reports each change. */
function Field(props: r<{ field: ConfirmDialogField }>) {
  const theme = useTheme();
  const value = useNativeState(props.field.value);
  const radius = theme.radius.card;
  return (
    <TextField
      value={value}
      onValueChange={props.field.onChangeText}
      singleLine
      colors={dialogFieldColors(theme)}
      shape={Shape.RoundedCorner({
        cornerRadii: {
          topStart: radius,
          topEnd: radius,
          bottomStart: radius,
          bottomEnd: radius,
        },
      })}
      keyboardOptions={{
        capitalization: props.field.autoCapitalize ?? "sentences",
        autoCorrectEnabled: false,
      }}
      modifiers={[fillMaxWidth()]}
    >
      <TextField.Label>
        <ComposeText>{props.field.label}</ComposeText>
      </TextField.Label>
    </TextField>
  );
}

/**
 * The Material 3 `AlertDialog` of a confirmation: the title, the message (and
 * a field, when it asks for text), Cancel on the dismiss side and the actions
 * on the confirm side, as text buttons. A tap outside it and the back gesture
 * ask to dismiss, which is Cancel. It is composed only while `visible`.
 */
export function AndroidConfirm(props: r<ConfirmDialogProps>) {
  const theme = useTheme();
  const { color } = theme;
  if (!props.visible) return null;
  const actionColor = (action: r<ConfirmDialogAction>) =>
    action.tone === "destructive"
      ? color.status.destructive
      : color.accent.fill;
  return (
    <Host
      colorScheme={theme.scheme}
      seedColor={theme.seed}
      pointerEvents="none"
      style={NATIVE_ANCHOR}
    >
      <AlertDialog
        onDismissRequest={props.onCancel}
        colors={{
          containerColor: color.surface.modal.base,
          titleContentColor: color.text.primary,
          textContentColor: color.text.secondary,
        }}
      >
        <AlertDialog.Title>
          {/* M3's dialog headline (headlineSmall); a bare Text takes the body style instead. */}
          <ComposeText style={{ typography: "headlineSmall" }}>
            {props.title}
          </ComposeText>
        </AlertDialog.Title>
        {(props.message !== undefined || props.field !== undefined) && (
          <AlertDialog.Text>
            <Column verticalArrangement={{ spacedBy: theme.spacing[3] }}>
              {props.message !== undefined && (
                <ComposeText
                  color={androidColor(color.text.secondary)}
                  style={nativeFont("supporting", "android")}
                >
                  {props.message}
                </ComposeText>
              )}
              {props.field !== undefined && <Field field={props.field} />}
            </Column>
          </AlertDialog.Text>
        )}
        <AlertDialog.ConfirmButton>
          {/* Side by side while they fit, then one above another, as Material lays out a dialog's buttons (a `choose` with long choices). */}
          <FlowRow horizontalArrangement={{ spacedBy: theme.spacing[1] }}>
            {props.actions.map((action: r<ConfirmDialogAction>) => (
              <TextButton
                key={action.label}
                onClick={action.onPress}
                enabled={action.disabled !== true}
                colors={{
                  contentColor: actionColor(action),
                  disabledContentColor: color.text.disabled,
                }}
              >
                <ComposeText>{action.label}</ComposeText>
              </TextButton>
            ))}
          </FlowRow>
        </AlertDialog.ConfirmButton>
        <AlertDialog.DismissButton>
          <TextButton
            onClick={props.onCancel}
            colors={{ contentColor: color.accent.fill }}
          >
            <ComposeText>{props.cancelLabel ?? "Cancel"}</ComposeText>
          </TextButton>
        </AlertDialog.DismissButton>
      </AlertDialog>
    </Host>
  );
}
