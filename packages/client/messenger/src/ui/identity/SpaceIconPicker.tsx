import { View } from "react-native";
import { Button } from "../controls/Button";
import type { IconName } from "../icons";
import { Icon } from "../primitives/Icon";
import { Touchable } from "../primitives/Touchable";
import { PATTERN_ROLES } from "../theme/patterns";
import { useTheme } from "../theme/useTheme";
import { SpaceIcon } from "./SpaceIcon";

/** One Space icon: a glyph key and a colour key, as the API stores them. */
export type SpaceIconChoice = { glyph: string; color: string };
type GlyphOption = { key: string; icon: IconName; label: string };
type ColorOption = { key: string; tone: number; label: string };

export type SpaceIconPickerProps = {
  /** The Space's name: it names the picker and the icon. */
  name: string;
  glyphs: readonly GlyphOption[];
  colors: readonly ColorOption[];
  /** The icon chosen now, or null for none. */
  value: SpaceIconChoice | null;
  /** The icon chosen, or null when it was taken away. */
  onChange: (value: r<SpaceIconChoice> | null) => void;
};

/** What the swatches and the glyph grid need: the options, the choice made and how to change it. */
type Choices = Pick<SpaceIconPickerProps, "glyphs" | "colors" | "onChange"> & {
  value: SpaceIconChoice;
};

/** One colour: a swatch of the Space colour inside a ring, the accent's when chosen, with a check. */
function Swatch(props: r<{ tone: number; chosen: boolean }>) {
  const theme = useTheme();
  const size = PATTERN_ROLES.swatch;
  const inner = size - 2 * PATTERN_ROLES.choiceRing;
  const tints = theme.spaceIconTints;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: props.chosen
          ? theme.color.accent.fill
          : theme.color.line.separator,
      }}
    >
      <View
        style={{
          width: inner,
          height: inner,
          borderRadius: inner / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: tints[props.tone % tints.length]?.background,
        }}
      >
        {props.chosen ? <Icon name="check" size="iconButtonSmall" /> : null}
      </View>
    </View>
  );
}

/** The colours, as a row of swatches, each a full touch target. */
function Colors(props: r<Choices>) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", justifyContent: "center" }}>
      {props.colors.map((color: r<ColorOption>) => (
        <Touchable
          key={color.key}
          accessibilityRole="radio"
          accessibilityLabel={`${color.label} colour`}
          checked={props.value.color === color.key}
          feedback="control"
          onPress={() =>
            props.onChange({ glyph: props.value.glyph, color: color.key })
          }
        >
          <View
            style={{
              width: theme.size.hit,
              height: theme.size.hit,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Swatch
              tone={color.tone}
              chosen={props.value.color === color.key}
            />
          </View>
        </Touchable>
      ))}
    </View>
  );
}

/** The glyphs, as a wrapping grid of round tiles; the chosen one takes the accent. */
function Glyphs(props: r<Choices>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        justifyContent: "center",
        gap: theme.spacing[2],
      }}
    >
      {props.glyphs.map((glyph: r<GlyphOption>) => {
        const chosen = props.value.glyph === glyph.key;
        return (
          <Touchable
            key={glyph.key}
            accessibilityRole="radio"
            accessibilityLabel={`${glyph.label} icon`}
            checked={chosen}
            feedback="control"
            onPress={() =>
              props.onChange({ glyph: glyph.key, color: props.value.color })
            }
          >
            <View
              style={{
                width: theme.size.hit,
                height: theme.size.hit,
                borderRadius: theme.radius.control,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: chosen
                  ? theme.color.accent.fill
                  : theme.color.surface.screen.inset,
              }}
            >
              <Icon
                name={glyph.icon}
                size="row"
                tone={chosen ? "onAccent" : "default"}
              />
            </View>
          </Touchable>
        );
      })}
    </View>
  );
}

/** The chosen icon's look, or null when the choice names a glyph or colour this app does not offer. */
function lookOf(props: r<SpaceIconPickerProps>) {
  const tone = props.colors.find(
    (color: r<ColorOption>) => color.key === props.value?.color,
  )?.tone;
  const icon = props.glyphs.find(
    (glyph: r<GlyphOption>) => glyph.key === props.value?.glyph,
  )?.icon;
  return props.value === null || tone === undefined || icon === undefined
    ? null
    : { value: props.value, look: { icon, tone } };
}

/**
 * A Space's icon to choose (Space Details): until one is chosen, the Camera
 * glyph in the Space's shape with the (+) at its corner, which is the button
 * that starts choosing (R3-47: no "Add icon" words); once chosen, the icon at
 * the profile header's size, a row of colours and a grid of glyphs from a
 * small fixed set (never a photo), and "Remove icon" to take it away.
 */
export function SpaceIconPicker(props: r<SpaceIconPickerProps>) {
  const theme = useTheme();
  const name = props.name.trim() === "" ? "Space" : props.name.trim();
  const first = {
    glyph: props.glyphs[0]?.key ?? "",
    color: props.colors[0]?.key ?? "",
  };
  const chosen = lookOf(props);
  if (chosen === null)
    return (
      <View style={{ alignItems: "center" }}>
        <Touchable
          accessibilityLabel="Choose Space icon"
          feedback="control"
          onPress={() => props.onChange(first)}
        >
          <SpaceIcon
            look={{ icon: "camera", tone: null }}
            name={name}
            size="header"
            addBadge
          />
        </Touchable>
      </View>
    );
  return (
    <View style={{ alignItems: "center", gap: theme.layout.item }}>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={`${name} icon`}
      >
        <SpaceIcon look={chosen.look} name={name} size="header" />
      </View>
      <View style={{ alignSelf: "stretch", gap: theme.spacing[2] }}>
        <Colors
          glyphs={props.glyphs}
          colors={props.colors}
          onChange={props.onChange}
          value={chosen.value}
        />
        <Glyphs
          glyphs={props.glyphs}
          colors={props.colors}
          onChange={props.onChange}
          value={chosen.value}
        />
      </View>
      <Button
        label="Remove icon"
        emphasis="tertiary"
        size="small"
        onPress={() => props.onChange(null)}
      />
    </View>
  );
}
