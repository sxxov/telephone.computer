import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";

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
  action: { marginTop: 16, padding: 12, backgroundColor: "#101820" },
  actionText: { color: "#ffffff", fontSize: 16, textAlign: "center" },
  link: { marginTop: 14, paddingVertical: 6 },
  linkText: { color: "#183d70", fontSize: 16 },
  status: { marginTop: 14, color: "#35454f", fontSize: 16 },
});
