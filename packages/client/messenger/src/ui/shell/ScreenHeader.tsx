import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { GlassIconButton } from "../components/GlassIconButton";
import { GlassSurface } from "../components/GlassSurface";
import { ScrollEdge } from "../components/ScrollEdge";
import { SecondaryButton } from "../components/SecondaryButton";
import { Text } from "../components/Text";
import type { IconName } from "../icons";
import type { ColorRole } from "../theme/theme";
import { useTheme } from "../theme/useTheme";

type HeaderAction = {
  /** What the control does; always spoken, since it is an icon. */
  label: string;
  onPress: () => void;
  icon?: IconName;
  /** In place of the glyph, such as the person's avatar. */
  node?: ReactNode;
  /** A plain text action in place of a round button: "Skip". It is also what is spoken. */
  text?: string;
  /** With `text`, on iOS the word sits in a glass capsule, as "Skip" and "Not now" do in the new Space flow. */
  glass?: boolean;
};

export type ScreenHeaderProps = {
  /** A pushed screen's title: a centred glass capsule on iOS, the app bar's title on Android. */
  title?: string;
  /** In place of the title: iMessage's avatar above a title capsule. */
  center?: ReactNode;
  /** The leading control: a back chevron, or the person's avatar. */
  leading?: HeaderAction;
  trailing?: readonly HeaderAction[];
  /** The surface the content scrolls on; the fade under the controls matches it. */
  surface?: ColorRole;
  /** How far below the status bar the fade under the controls reaches (iOS); by default the header's height. */
  fade?: number;
};

/** Gap between the status bar and the floating controls, and between controls. */
const TOP_GAP = 4;
const BETWEEN = 8;

/**
 * Where scrolled content starts below the header: the floating controls on iOS
 * sit over the content, so it begins below them; Android's app bar takes its
 * own row, so it begins at zero. `extra` is how much taller than the controls
 * the header's centre is (iOS only).
 */
export function useHeaderInset(extra = 0): number {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return theme.platform === "ios"
    ? insets.top + theme.size.headerContent + extra
    : theme.size.headerContent;
}

/** The word as a plain text button, or on iOS with `glass` in a capsule of glass. */
function TextAction(props: r<{ action: HeaderAction }>) {
  const theme = useTheme();
  const button = (
    <SecondaryButton
      variant="text"
      label={props.action.text ?? props.action.label}
      onPress={props.action.onPress}
    />
  );
  if (props.action.glass !== true || theme.platform !== "ios") return button;
  return (
    <GlassSurface radius={theme.size.hit / 2} interactive>
      {button}
    </GlassSurface>
  );
}

function Action(props: r<{ action: HeaderAction; plain?: boolean }>) {
  if (props.action.text !== undefined)
    return <TextAction action={props.action} />;
  return (
    <GlassIconButton
      label={props.action.label}
      onPress={props.action.onPress}
      tone={props.plain === true ? "plain" : "default"}
      {...(props.action.icon === undefined ? {} : { icon: props.action.icon })}
    >
      {props.action.node}
    </GlassIconButton>
  );
}

function IosHeader(props: r<ScreenHeaderProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const trailing = props.trailing ?? [];
  // A long title stops short of the controls on both sides.
  const controls = Math.max(1, trailing.length);
  const titleSide =
    theme.space.lg +
    controls * theme.size.hit +
    (controls - 1) * BETWEEN +
    BETWEEN;
  return (
    <>
      <ScrollEdge
        edge="top"
        height={insets.top + (props.fade ?? theme.size.headerHeight)}
        color={props.surface ?? "page"}
      />
      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          top: insets.top + TOP_GAP,
          left: theme.space.lg,
          right: theme.space.lg,
          flexDirection: "row",
          alignItems: "flex-start",
          justifyContent: "space-between",
        }}
      >
        <View>
          {props.leading !== undefined && <Action action={props.leading} />}
        </View>
        <View style={{ flexDirection: "row", gap: BETWEEN }}>
          {trailing.map((action: r<HeaderAction>) => (
            <Action key={action.label} action={action} />
          ))}
        </View>
      </View>
      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          top: insets.top + TOP_GAP,
          left: titleSide,
          right: titleSide,
          alignItems: "center",
        }}
      >
        {props.center ??
          (props.title !== undefined && (
            <GlassSurface radius={theme.radius.capsule}>
              <View
                style={{
                  height: theme.size.hit,
                  paddingHorizontal: theme.space.lg,
                  justifyContent: "center",
                }}
              >
                <Text role="headline" numberOfLines={1} header>
                  {props.title}
                </Text>
              </View>
            </GlassSurface>
          ))}
      </View>
    </>
  );
}

function AndroidHeader(props: r<ScreenHeaderProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        height: insets.top + theme.size.headerHeight,
        paddingTop: insets.top,
        paddingHorizontal: theme.space.sm,
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: theme.colors[props.surface ?? "page"],
      }}
    >
      {props.leading !== undefined && <Action action={props.leading} plain />}
      <View style={{ flex: 1, paddingHorizontal: theme.space.sm }}>
        {props.center ??
          (props.title !== undefined && (
            <Text role="title" numberOfLines={1} header>
              {props.title}
            </Text>
          ))}
      </View>
      <View style={{ flexDirection: "row", gap: theme.space.xs }}>
        {(props.trailing ?? []).map((action: r<HeaderAction>) => (
          <Action key={action.label} action={action} />
        ))}
      </View>
    </View>
  );
}

/**
 * The screen header of the routes not yet on the platform's own bar (chat
 * settings, Settings, the new Space flow, the first run and search keep it until
 * their own cards; Chats, the conversation and Update use the native bar). On
 * iOS 26 the controls float as glass over the content, which fades under them;
 * on Android it is a flat Material 3 top app bar. No bottom tabs: a screen is
 * reached by pushing, and left by the back control.
 */
export function ScreenHeader(props: r<ScreenHeaderProps>) {
  const theme = useTheme();
  return theme.platform === "ios" ? (
    <IosHeader {...props} />
  ) : (
    <AndroidHeader {...props} />
  );
}
