import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { HIDDEN } from "../primitives/a11y";
import { BrandArt as Art } from "./art/BrandArt";
import { Icon } from "../primitives/Icon";
import { marks } from "../theme/marks";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { useRing } from "./ring";

/** A mark's size and where it sits past the avatar's box. */
type Placement = { size: number; offset: number };

/** A network's logo on a ring of the colour behind it, so it reads as cut out (C137, ui.md 1.8). */
export function NetworkMark(
  props: r<{ network: SourceNetwork; size: number; logo: number }>,
) {
  const theme = useTheme();
  const ring = useRing();
  return (
    <View
      {...HIDDEN}
      style={{
        width: props.size,
        height: props.size,
        borderRadius: theme.radius.control,
        backgroundColor: ring,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Art network={props.network} size={props.logo} />
    </View>
  );
}

/**
 * A mark at a corner of an avatar: the network badge, or the (+) that says a
 * photo can be set (R3-47), at the bottom; the remove mark at the top.
 */
export function CornerMark(
  props: r<
    Placement & {
      at: "top" | "bottom";
      mark:
        | { kind: "network"; network: SourceNetwork; logo: number }
        | { kind: "add" | "remove"; avatar: keyof Theme["size"]["avatar"] };
    }
  >,
) {
  const theme = useTheme();
  const ring = useRing();
  const { mark } = props;
  return (
    <View
      {...HIDDEN}
      style={{
        position: "absolute",
        right: props.offset,
        ...(props.at === "top"
          ? { top: props.offset }
          : { bottom: props.offset }),
      }}
    >
      {mark.kind === "network" ? (
        <NetworkMark
          network={mark.network}
          size={props.size}
          logo={mark.logo}
        />
      ) : (
        <View
          style={{
            width: props.size,
            height: props.size,
            padding: marks(theme).ring,
            borderRadius: theme.radius.control,
            backgroundColor: ring,
          }}
        >
          <View
            style={{
              flex: 1,
              borderRadius: theme.radius.control,
              // The (+) is the accent; the remove mark is the quiet grey, so it is never the loudest mark in a strip (AD0-92).
              backgroundColor:
                mark.kind === "add"
                  ? theme.color.accent.fill
                  : theme.color.text.secondary,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon
              name={mark.kind === "add" ? "add" : "close"}
              size={{ avatar: mark.avatar, part: "corner" }}
              tone="onAccent"
            />
          </View>
        </View>
      )}
    </View>
  );
}
