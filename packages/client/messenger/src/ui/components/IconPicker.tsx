import { Pressable, View } from "react-native";
import type { IconName } from "../icons";
import { useTheme } from "../theme/useTheme";
import {
  ExpressiveShape,
  shapeName,
  type ShapeChoice,
} from "./ExpressiveShape";
import { Icon } from "./Icon";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { SecondaryButton } from "./SecondaryButton";
import { SpaceIcon } from "./SpaceIcon";

/** The default circle's size, and the Camera glyph inside it. */
const SIZE = 112;
const GLYPH = 36;
/** A glyph or colour choice is a full touch target; the colour's swatch inside it is smaller. */
const SWATCH = 28;
/** The ring round a swatch is a larger fill under it, never a border. */
const RING = 2;

/** One Space icon: a glyph key and a colour key, as the API stores them. */
export type IconChoice = { glyph: string; color: string };
type GlyphOption = { key: string; icon: IconName; label: string };
type ColorOption = { key: string; tone: number; label: string };

export type IconPickerProps = {
  /** The Space's name: it names the picker and, with no icon, gives the circle's letter. */
  name: string;
  glyphs: readonly r<GlyphOption>[];
  colors: readonly r<ColorOption>[];
  /** The icon chosen now, or null for none. */
  value: r<IconChoice> | null;
  /** The icon chosen, or null when it was taken away. */
  onChange: (value: r<IconChoice> | null) => void;
  /** The circle's size; 112 by default. */
  size?: number;
  /**
   * Android: the Space's Material 3 Expressive shape in place of the circle,
   * for the empty button and the chosen icon (`{ role: "space" }`, ui.md 1.10).
   * iOS keeps the circle.
   */
  shape?: ShapeChoice;
  layout?: Layout | undefined;
};

/** The empty icon: the Camera glyph on the quiet fill, in the circle or the Space's shape. */
function EmptyIcon(props: r<{ size: number; shape: ShapeChoice | undefined }>) {
  const theme = useTheme();
  const glyph = <Icon name="camera" size={GLYPH} color="primary" />;
  if (
    theme.platform === "android" &&
    props.shape !== undefined &&
    shapeName(props.shape) !== "circle"
  )
    return (
      <ExpressiveShape
        shape={props.shape}
        size={props.size}
        fill={theme.tokens.muted}
      >
        {glyph}
      </ExpressiveShape>
    );
  return (
    <View
      style={{
        width: props.size,
        height: props.size,
        borderRadius: props.size / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: theme.tokens.muted,
      }}
    >
      {glyph}
    </View>
  );
}

/** What the swatches and the glyph grid need: the options, the choice made and how to change it. */
type Choices = Pick<IconPickerProps, "glyphs" | "colors" | "onChange"> & {
  value: r<IconChoice>;
};

/** The colours, as a row of swatches; the chosen one holds a check. */
function Colors(props: r<Choices>) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", justifyContent: "center" }}>
      {props.colors.map((color: r<ColorOption>) => {
        const chosen = props.value.color === color.key;
        const tint =
          theme.spaceIconTints[color.tone % theme.spaceIconTints.length];
        return (
          <Pressable
            key={color.key}
            accessibilityRole="radio"
            accessibilityLabel={`${color.label} colour`}
            accessibilityState={{ checked: chosen }}
            onPress={() =>
              props.onChange({ glyph: props.value.glyph, color: color.key })
            }
            {...pressFeedback(theme, {
              width: theme.size.hit,
              height: theme.size.hit,
              borderRadius: theme.size.hit / 2,
              alignItems: "center",
              justifyContent: "center",
            })}
          >
            <View
              style={{
                width: SWATCH,
                height: SWATCH,
                borderRadius: SWATCH / 2,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: chosen
                  ? theme.tokens.primary
                  : theme.tokens.border,
              }}
            >
              <View
                style={{
                  width: SWATCH - 2 * RING,
                  height: SWATCH - 2 * RING,
                  borderRadius: (SWATCH - 2 * RING) / 2,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: tint?.background,
                }}
              >
                {chosen && <Icon name="check" size={16} color="primary" />}
              </View>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The glyphs, as a wrapping grid of tiles; the chosen one is tinted. */
function Glyphs(props: r<Choices>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        justifyContent: "center",
        gap: theme.space.sm,
      }}
    >
      {props.glyphs.map((glyph: r<GlyphOption>) => {
        const chosen = props.value.glyph === glyph.key;
        return (
          <Pressable
            key={glyph.key}
            accessibilityRole="radio"
            accessibilityLabel={`${glyph.label} icon`}
            accessibilityState={{ checked: chosen }}
            onPress={() =>
              props.onChange({ glyph: glyph.key, color: props.value.color })
            }
            {...pressFeedback(theme, {
              width: theme.size.hit,
              height: theme.size.hit,
              borderRadius: theme.size.hit / 2,
              alignItems: "center",
              justifyContent: "center",
            })}
          >
            <View
              style={{
                width: theme.size.hit,
                height: theme.size.hit,
                borderRadius: theme.size.hit / 2,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: chosen
                  ? theme.tokens.primary
                  : theme.tokens.muted,
              }}
            >
              <Icon
                name={glyph.icon}
                color={chosen ? "primaryForeground" : "foreground"}
              />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * The large round icon of a Space, with the word under it that adds or removes
 * it. Until one is chosen the circle is a button on the quiet fill with the
 * Camera icon (it sits in a form row, which is content, so it is not glass);
 * choosing one draws it and shows what to change: a colour and a glyph from a
 * small fixed set, never a photo.
 */
export function IconPicker(props: r<IconPickerProps>) {
  const theme = useTheme();
  const size = props.size ?? SIZE;
  const name = props.name.trim() === "" ? "Space" : props.name.trim();
  const first = {
    glyph: props.glyphs[0]?.key ?? "",
    color: props.colors[0]?.key ?? "",
  };
  const tone = props.colors.find(
    (color: r<ColorOption>) => color.key === props.value?.color,
  )?.tone;
  const icon = props.glyphs.find(
    (glyph: r<GlyphOption>) => glyph.key === props.value?.glyph,
  )?.icon;
  const chosen =
    props.value === null || tone === undefined || icon === undefined
      ? null
      : { value: props.value, look: { icon, tone } };
  return (
    <View style={[{ alignItems: "center", gap: theme.space.xs }, props.layout]}>
      {chosen === null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose Space icon"
          onPress={() => props.onChange(first)}
          {...pressFeedback(theme, { width: size, height: size })}
        >
          <EmptyIcon size={size} shape={props.shape} />
        </Pressable>
      ) : (
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={`${name} icon`}
        >
          <SpaceIcon
            look={chosen.look}
            name={name}
            size={size}
            shape={props.shape}
          />
        </View>
      )}
      {chosen !== null && (
        <View
          style={{
            alignSelf: "stretch",
            gap: theme.space.sm,
            paddingHorizontal: theme.space.lg,
          }}
        >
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
      )}
      <SecondaryButton
        variant="text"
        label={chosen === null ? "Add icon" : "Remove icon"}
        onPress={() => props.onChange(chosen === null ? first : null)}
      />
    </View>
  );
}
