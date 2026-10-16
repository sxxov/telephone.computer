import { View } from "react-native";
import { Chip } from "../components/Chip";
import { Popover } from "../components/Popover";
import { SecondaryButton } from "../components/SecondaryButton";
import { Text } from "../components/Text";
import { useAnchor } from "../components/useAnchor";
import { useTheme } from "../theme/useTheme";

/** A button that opens a popover pointing at it: the catalogue's live check of the Popover primitive. */
export function PopoverDemo() {
  const theme = useTheme();
  const anchor = useAnchor();
  return (
    <>
      <View
        ref={anchor.ref}
        collapsable={false}
        style={{ alignSelf: "flex-start" }}
      >
        <SecondaryButton label="Open a popover" onPress={anchor.open} />
      </View>
      <Popover
        visible={anchor.rect !== null}
        anchor={anchor.rect}
        onClose={anchor.close}
        label="Message memories"
      >
        <View style={{ gap: theme.space.xs, padding: theme.space.md }}>
          <Text role="body">Clinic visit for Ah Ma at 11</Text>
          <Chip label="Yours" tone="tint" strong />
        </View>
      </Popover>
    </>
  );
}
