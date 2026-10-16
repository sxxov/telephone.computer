import { Pressable, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { Avatar } from "./Avatar";
import { GlassSurface } from "./GlassSurface";
import { Icon } from "./Icon";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { SecondaryButton } from "./SecondaryButton";

/** The picker circle's size, and the Camera glyph inside it. */
const SIZE = 112;
const GLYPH = 36;

export type IconPickerProps = {
  /** The Space's name: with an icon chosen the circle shows its first letter. */
  name: string;
  chosen: boolean;
  /** Adds the icon, or takes it away. */
  onToggle: () => void;
  layout?: Layout | undefined;
};

/**
 * The large round icon of a Space with the word under it that adds or removes
 * it. Until one is chosen the circle is a glass button with the Camera icon;
 * once chosen it shows the name's first letter, as an avatar does.
 */
export function IconPicker(props: r<IconPickerProps>) {
  const theme = useTheme();
  const name = props.name.trim() === "" ? "Space" : props.name.trim();
  return (
    <View style={[{ alignItems: "center", gap: theme.space.xs }, props.layout]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          props.chosen
            ? "Space icon chosen. Tap to remove"
            : "Choose Space icon"
        }
        onPress={props.onToggle}
        {...pressFeedback(theme, { width: SIZE, height: SIZE })}
      >
        {props.chosen ? (
          <Avatar name={name} seed={name} size={SIZE} />
        ) : (
          <GlassSurface radius={SIZE / 2} interactive>
            <View
              style={{
                width: SIZE,
                height: SIZE,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="camera" size={GLYPH} color="tint" />
            </View>
          </GlassSurface>
        )}
      </Pressable>
      <SecondaryButton
        variant="text"
        label={props.chosen ? "Remove icon" : "Add icon"}
        onPress={props.onToggle}
      />
    </View>
  );
}
