import { View } from "react-native";
import { Pending } from "../../feedback/pending";
import { useTheme } from "../../theme/useTheme";
import { labelStyleOf, type ButtonLook } from "../look";

/**
 * How much of its words' width a pending label's ink takes, as a share of the characters: the ink is always narrower
 * than the real label, which is laid out unseen beside it and sets the button's frame, so the ink never changes it.
 */
const LABEL_SHARE = 0.7;

/** How strong the ink is on a primary button's fill, over which the skeleton ink (the label colour at 10 %) would not show. */
const ON_FILL = 0.35;

/**
 * The label slot of a button whose state is still being read (C146): the ink
 * of one line of the button's label style, under its own shimmer, in the
 * place of its words. A primary button's ink is its label colour over the
 * accent, at a share of it.
 */
export function PendingLabel(props: r<{ look: ButtonLook }>) {
  const theme = useTheme();
  const { look } = props;
  const ink = (
    <Pending.Value
      chars={Math.max(2, Math.round(look.label.length * LABEL_SHARE))}
      textStyle={labelStyleOf(look.size, theme.platform)}
      {...(look.emphasis === "primary"
        ? { fill: theme.color.text.onAccent }
        : {})}
    />
  );
  return look.emphasis === "primary" ? (
    <View style={{ opacity: ON_FILL }}>{ink}</View>
  ) : (
    ink
  );
}
