import type { ReactNode } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
} from "react-native";

export function FormScreen({
  title,
  children,
}: r<{ title: string; children: ReactNode }>) {
  return (
    <ScrollView
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
    >
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {children}
    </ScrollView>
  );
}

type FieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  kind?: "email" | "password" | "new_password" | "name";
};

const fieldKinds: Record<NonNullable<FieldProps["kind"]>, TextInputProps> = {
  email: {
    autoCapitalize: "none",
    autoComplete: "email",
    keyboardType: "email-address",
    textContentType: "emailAddress",
  },
  password: {
    autoCapitalize: "none",
    autoComplete: "current-password",
    secureTextEntry: true,
    textContentType: "password",
  },
  new_password: {
    autoCapitalize: "none",
    autoComplete: "new-password",
    secureTextEntry: true,
    textContentType: "newPassword",
  },
  name: { autoCapitalize: "words", autoComplete: "name" },
};

export function Field({
  label,
  value,
  onChange,
  kind = "name",
}: r<FieldProps>) {
  return (
    <TextInput
      accessibilityLabel={label}
      onChangeText={onChange}
      placeholder={label}
      style={styles.input}
      value={value}
      {...fieldKinds[kind]}
    />
  );
}

export function Action({
  label,
  onPress,
  disabled = false,
  quiet = false,
}: r<{
  label: string;
  onPress: () => void;
  disabled?: boolean;
  quiet?: boolean;
}>) {
  return (
    <Pressable
      accessibilityRole={quiet ? "link" : "button"}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={quiet ? styles.link : styles.action}
    >
      <Text style={quiet ? styles.linkText : styles.actionText}>{label}</Text>
    </Pressable>
  );
}

/**
 * An action that asks before it runs: the first press shows the question with
 * a confirm and a cancel action. The caller holds whether it is asking, so
 * this stays render-only.
 */
export function ConfirmAction({
  label,
  question,
  confirmLabel,
  asking,
  disabled = false,
  onAsk,
  onCancel,
  onConfirm,
}: r<{
  label: string;
  question: string;
  confirmLabel: string;
  asking: boolean;
  disabled?: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}>) {
  if (!asking)
    return <Action quiet label={label} disabled={disabled} onPress={onAsk} />;
  return (
    <>
      <Text accessibilityLiveRegion="polite" style={styles.status}>
        {question}
      </Text>
      <Action label={confirmLabel} disabled={disabled} onPress={onConfirm} />
      <Action quiet label="Cancel" onPress={onCancel} />
    </>
  );
}

export function Status({ text }: r<{ text: string }>) {
  if (text === "") return null;
  return (
    <Text accessibilityLiveRegion="polite" style={styles.status}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  screen: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingVertical: 24,
    backgroundColor: "#ffffff",
  },
  title: { fontSize: 24, fontWeight: "600", color: "#101820" },
  input: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#70818b",
    padding: 12,
    fontSize: 16,
  },
  action: { marginTop: 16, padding: 12, backgroundColor: "#101820" },
  actionText: { color: "#ffffff", fontSize: 16, textAlign: "center" },
  link: { marginTop: 14, paddingVertical: 6 },
  linkText: { color: "#183d70", fontSize: 16 },
  status: { marginTop: 14, color: "#35454f", fontSize: 16 },
});
