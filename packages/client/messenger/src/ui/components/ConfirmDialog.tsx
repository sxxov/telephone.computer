import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { corners } from "../theme/radius";
import type { ColorRole, Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { GlassSurface } from "./GlassSurface";
import { hitSlopFor } from "./hit";
import { pressFeedback } from "./press";
import { Text } from "./Text";

/** The height of an action row in the iOS sheet, and of the provider capsule. */
const SHEET_ROW = 56;
const PROVIDER_HEIGHT = 50;
/** The widest an Android dialog gets (Material's basic dialog). */
const DIALOG_MAX_WIDTH = 312;

type ConfirmDialogAction = {
  label: string;
  onPress: () => void;
  /**
   * `destructive` is the loss the dialog asks about; `provider` is a
   * "Confirm with Apple" capsule, shown as the one main action.
   */
  tone?: "default" | "destructive" | "provider";
  disabled?: boolean;
};

/** A line of text the dialog asks for, such as a name or an invitation code. */
type ConfirmDialogField = {
  /** The screen-reader name, shown too as the placeholder. */
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  autoCapitalize?: "none" | "sentences" | "words";
};

export type ConfirmDialogProps = {
  visible: boolean;
  title: string;
  message?: string;
  /** Text the dialog asks for, under the message. */
  field?: ConfirmDialogField;
  /** What the dialog can do, above Cancel. */
  actions: readonly ConfirmDialogAction[];
  /** Runs for Cancel, the dim behind the dialog and the system's back gesture. */
  onCancel: () => void;
  cancelLabel?: string;
};

function labelColor(action: r<ConfirmDialogAction>): ColorRole {
  if (action.disabled === true) return "disabledLabel";
  return action.tone === "destructive" ? "destructive" : "tint";
}

function Field(props: r<{ field: ConfirmDialogField }>) {
  const theme = useTheme();
  const { maxFontSizeMultiplier, ...type } = theme.type.body;
  return (
    <TextInput
      accessibilityLabel={props.field.label}
      placeholder={props.field.label}
      placeholderTextColor={theme.colors.labelSecondary}
      value={props.field.value}
      onChangeText={props.field.onChangeText}
      autoCapitalize={props.field.autoCapitalize ?? "sentences"}
      autoCorrect={false}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      style={[
        type,
        {
          height: theme.size.hit,
          borderRadius: theme.radius.capsule,
          paddingHorizontal: theme.space.md,
          marginTop: theme.space.md,
          backgroundColor: theme.colors.fill,
          color: theme.colors.label,
        },
      ]}
    />
  );
}

function Heading(
  props: r<{
    title: string;
    message: string | undefined;
    field: ConfirmDialogField | undefined;
  }>,
) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <View style={{ gap: theme.space.xs }}>
      <Text role={ios ? "headline" : "title"} center={ios} header>
        {props.title}
      </Text>
      {props.message !== undefined && (
        <Text
          role={ios ? "caption" : "callout"}
          color="labelSecondary"
          center={ios}
        >
          {props.message}
        </Text>
      )}
      {props.field !== undefined && <Field field={props.field} />}
    </View>
  );
}

/** A "Confirm with Apple" capsule: a black pill on iOS, Material's filled button on Android. */
function ProviderAction(props: r<{ action: ConfirmDialogAction }>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const height = ios ? PROVIDER_HEIGHT : theme.size.button;
  const disabled = props.action.disabled === true;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.action.label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={hitSlopFor(theme, { height })}
      onPress={props.action.onPress}
      {...pressFeedback(theme, {
        height,
        borderRadius: height / 2,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: theme.space.xxl,
      })}
    >
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius: height / 2,
            backgroundColor: disabled
              ? theme.colors.disabledFill
              : ios
                ? theme.colors.label
                : theme.colors.tint,
          },
        ]}
      />
      <Text
        role="headline"
        // The iOS capsule is the label colour (black, white in dark), so its text is the page's.
        color={disabled ? "disabledLabel" : ios ? "pageList" : "onTint"}
        numberOfLines={1}
      >
        {props.action.label}
      </Text>
    </Pressable>
  );
}

/** One action of the iOS sheet: a full-width text row under a hairline. */
function SheetRow(props: r<{ action: ConfirmDialogAction }>) {
  const theme = useTheme();
  const { action } = props;
  if (action.tone === "provider")
    return (
      <View style={{ paddingHorizontal: theme.space.lg, paddingBottom: 4 }}>
        <ProviderAction action={action} />
      </View>
    );
  const disabled = action.disabled === true;
  return (
    <View>
      <View
        pointerEvents="none"
        style={{
          height: StyleSheet.hairlineWidth,
          backgroundColor: theme.colors.separator,
        }}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={action.label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={action.onPress}
        {...pressFeedback(theme, {
          height: SHEET_ROW,
          alignItems: "center",
          justifyContent: "center",
        })}
      >
        <Text role="headline" color={labelColor(action)}>
          {action.label}
        </Text>
      </Pressable>
    </View>
  );
}

function IosSheet(props: r<ConfirmDialogProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const radius = theme.radius.sheet;
  const cancel: ConfirmDialogAction = {
    label: props.cancelLabel ?? "Cancel",
    onPress: props.onCancel,
  };
  return (
    <GlassSurface
      tone="sheet"
      radius={corners({ topLeft: radius, topRight: radius })}
    >
      <View
        accessibilityViewIsModal
        style={{ paddingTop: theme.space.xxl, paddingBottom: insets.bottom }}
      >
        <View
          style={{
            paddingHorizontal: theme.space.xxl,
            paddingBottom: theme.space.xl,
          }}
        >
          <Heading
            title={props.title}
            message={props.message}
            field={props.field}
          />
        </View>
        {props.actions.map((action: r<ConfirmDialogAction>) => (
          <SheetRow key={action.label} action={action} />
        ))}
        <SheetRow action={cancel} />
      </View>
    </GlassSurface>
  );
}

/** An Android action: a text button, or the filled provider button. */
function DialogAction(props: r<{ action: ConfirmDialogAction }>) {
  const theme = useTheme();
  const { action } = props;
  if (action.tone === "provider") return <ProviderAction action={action} />;
  const disabled = action.disabled === true;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={hitSlopFor(theme, { height: theme.size.button })}
      onPress={action.onPress}
      {...pressFeedback(theme, {
        height: theme.size.button,
        paddingHorizontal: theme.space.md,
        alignItems: "center",
        justifyContent: "center",
      })}
    >
      <Text role="headline" color={labelColor(action)} numberOfLines={1}>
        {action.label}
      </Text>
    </Pressable>
  );
}

function AndroidDialog(props: r<ConfirmDialogProps>) {
  const theme = useTheme();
  const cancel: ConfirmDialogAction = {
    label: props.cancelLabel ?? "Cancel",
    onPress: props.onCancel,
  };
  return (
    <View
      accessibilityViewIsModal
      style={{
        maxWidth: DIALOG_MAX_WIDTH,
        width: "100%",
        marginHorizontal: theme.space.xxl,
      }}
    >
      <GlassSurface tone="sheet" radius={theme.radius.sheet}>
        <View style={{ padding: theme.space.xxl, gap: theme.space.xl }}>
          <Heading
            title={props.title}
            message={props.message}
            field={props.field}
          />
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              justifyContent: "flex-end",
              gap: theme.space.sm,
            }}
          >
            <DialogAction action={cancel} />
            {props.actions.map((action: r<ConfirmDialogAction>) => (
              <DialogAction key={action.label} action={action} />
            ))}
          </View>
        </View>
      </GlassSurface>
    </View>
  );
}

function placement(theme: r<Theme>) {
  return theme.platform === "ios"
    ? ({ justifyContent: "flex-end" } as const)
    : ({ justifyContent: "center", alignItems: "center" } as const);
}

/**
 * A confirmation that asks before something that cannot be undone: a glass
 * sheet from the bottom on iOS, a Material 3 dialog on Android. It dims the
 * screen, holds the title, a short message and its actions with Cancel last,
 * and closes without choosing anything on Cancel, a tap on the dim or the
 * system's back gesture.
 */
export function ConfirmDialog(props: r<ConfirmDialogProps>) {
  const theme = useTheme();
  return (
    <Modal
      transparent
      animationType="fade"
      statusBarTranslucent
      visible={props.visible}
      onRequestClose={props.onCancel}
    >
      <KeyboardAvoidingView
        behavior={theme.platform === "ios" ? "padding" : undefined}
        style={[styles.fill, placement(theme)]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Dismiss ${props.title}`}
          onPress={props.onCancel}
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: theme.colors.scrim },
          ]}
        />
        {theme.platform === "ios" ? (
          <IosSheet {...props} />
        ) : (
          <AndroidDialog {...props} />
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
