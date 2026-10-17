import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { PrimaryButton } from "../../../ui/components/PrimaryButton";
import { SecondaryButton } from "../../../ui/components/SecondaryButton";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";

/**
 * A plain page of text and actions on the page colour. The route's native bar
 * carries the screen's title, so a screen leaves `title` out; one whose route
 * has no title of its own passes it and gets a heading in the page.
 */
export function FormScreen({
  title,
  children,
}: r<{ title?: string; children: ReactNode }>) {
  const theme = useTheme();
  return (
    <ScrollView
      style={{ backgroundColor: theme.tokens.background }}
      // Under the native bar, the content starts below it.
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{
        flexGrow: 1,
        padding: theme.space.xl,
        gap: theme.space.md,
      }}
      keyboardShouldPersistTaps="handled"
    >
      {title !== undefined && (
        <Text role="title" header>
          {title}
        </Text>
      )}
      {children}
    </ScrollView>
  );
}

/** The page's main action as the system's prominent button, or with `quiet` a plain text button. */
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
  return quiet ? (
    <SecondaryButton
      variant="text"
      label={label}
      onPress={onPress}
      disabled={disabled}
      layout={{ alignSelf: "flex-start" }}
    />
  ) : (
    <PrimaryButton label={label} onPress={onPress} disabled={disabled} />
  );
}

/** A line that says how things stand, read out when it changes; nothing when it is empty. */
export function Status({ text }: r<{ text: string }>) {
  if (text === "") return null;
  return (
    <View accessibilityLiveRegion="polite">
      <Text role="callout" color="mutedForeground">
        {text}
      </Text>
    </View>
  );
}
