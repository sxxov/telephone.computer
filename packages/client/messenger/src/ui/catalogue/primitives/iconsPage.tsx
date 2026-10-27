import { useState } from "react";
import {
  Text as NativeTextView,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { Icon, Text } from "../../index";
import { iconMetrics, type IconRole } from "../../primitives/iconSize";
import type { TypeStyleName } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { Variant, Variants } from "../Demo";

/** How far a measured glyph may be from its words' em: a pixel of layout rounding. */
const SAME = 0.06;

/**
 * The size the words of a style are drawn at on this device, measured: a text
 * with its line height equal to its font size takes exactly one em of height,
 * scaled by the same Dynamic Type ramp or font curve and held to the same cap
 * as the words. It is drawn invisible, out of the layout.
 */
function Em(props: r<{ style: TypeStyleName; report: (em: number) => void }>) {
  const theme = useTheme();
  const style = theme.textStyle[props.style];
  const { fontSize, maxFontSizeMultiplier } = style.rn;
  // A text size set while the page is open does not lay a text out again on iOS: one view per font scale (as `Text`'s).
  const { fontScale } = useWindowDimensions();
  return (
    <NativeTextView
      key={fontScale}
      dynamicTypeRamp={style.ramp}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      onLayout={(event: r<LayoutChangeEvent>) =>
        props.report(event.nativeEvent.layout.height)
      }
      style={{
        position: "absolute",
        opacity: 0,
        fontSize,
        lineHeight: fontSize,
      }}
    >
      Aa
    </NativeTextView>
  );
}

/**
 * One role: its glyph over a grey square of the words' measured em, beside the
 * words, so a glyph that is larger or smaller than 1em shows its square or
 * overflows it, with the glyph over the em as a number. A glyph beside words
 * that is not 1.00 times their em is written in the warning colour, so a
 * mismatch shows at a glance; a standalone glyph shows its share of the body
 * words it sits beside for scale only.
 */
function RoleRow(props: r<{ role: IconRole }>) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const [em, setEm] = useState<number | null>(null);
  const spec = theme.size.icon[props.role];
  const style: TypeStyleName = spec.kind === "text" ? spec.style : "body";
  const { box } = iconMetrics(theme, props.role, fontScale);
  const share = em === null ? null : box / em;
  const wanted = spec.kind === "text" ? (spec.scale ?? 1) : 1;
  const off =
    spec.kind === "text" && share !== null && Math.abs(share - wanted) > SAME;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.spacing[3],
      }}
    >
      <View
        style={{
          width: Math.max(box, em ?? 0),
          height: Math.max(box, em ?? 0),
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {em === null ? null : (
          <View
            style={{
              position: "absolute",
              width: em,
              height: em,
              backgroundColor: theme.color.line.separator,
            }}
          />
        )}
        <Icon name="people" size={props.role} />
      </View>
      <View style={{ flex: 1 }}>
        <Text textStyle={style}>Members</Text>
        <Em style={style} report={setEm} />
      </View>
      <Text textStyle="caption" tone={off ? "destructive" : "secondary"}>
        {share === null || em === null
          ? ""
          : `${box.toFixed(1)} / ${em.toFixed(1)} = ${share.toFixed(2)}×`}
      </Text>
    </View>
  );
}

/** The roles of one kind, in the order the theme lists them, each named for what it follows. */
function Roles(props: r<{ kind: "text" | "alone" }>) {
  const theme = useTheme();
  const roles = (Object.keys(theme.size.icon) as IconRole[]).filter(
    (role: IconRole) => theme.size.icon[role].kind === props.kind,
  );
  return (
    <>
      {roles.map((role: IconRole) => {
        const spec = theme.size.icon[role];
        return (
          <Variant
            key={role}
            name={
              spec.kind === "text"
                ? `${role}: beside words, ${String(spec.scale ?? 1)}em of ${spec.style}`
                : `${role}: on its own, shown beside body words`
            }
          >
            <RoleRow role={role} />
          </Variant>
        );
      })}
    </>
  );
}

/**
 * The Insert arrow as it ends a row of words (OWN-5, T15), set beside its siblings at one scale: the two suggestions'
 * rows carry the same arrow, at the trailing role (its ink about 0.6em of the words, in the secondary tone), over
 * the arrow at a full em in the primary tone that read larger and heavier than the letters.
 */
function TrailingSiblings() {
  const theme = useTheme();
  const row = (name: string, size: IconRole, tone: "secondary" | "default") => (
    <Variant name={name}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: theme.spacing[3],
        }}
      >
        <Text textStyle="body">Boleh, jumpa di lobi</Text>
        <Icon name="insert" size={size} tone={tone} />
      </View>
    </Variant>
  );
  return (
    <>
      {row(
        "Trailing action glyph, two rows alike (the Insert arrow)",
        "trailing",
        "secondary",
      )}
      {row(
        "The second row: the same glyph, the same size, tone and place",
        "trailing",
        "secondary",
      )}
      {row("Before: a full em in the primary tone", "body", "default")}
    </>
  );
}

/**
 * Every icon role beside its words, at the text size now on the device (C142).
 * A glyph beside words is 1em of them and reads 1.00x; one on its own is a
 * single size per platform. Each glyph sits over a grey square of its words'
 * em, so a glyph larger or smaller than its words stands out, and the ratio
 * turns red when a beside-words glyph is off by more than a pixel.
 */
export function IconsPage() {
  return (
    <Variants>
      <TrailingSiblings />
      <Roles kind="text" />
      <Roles kind="alone" />
    </Variants>
  );
}
