import { Stack } from "expo-router";
import { View } from "react-native";
import { AppleSignInButton } from "../../components/AppleSignInButton";
import { ActionStack, BottomAction } from "../../components/BottomAction";
import { BottomDock } from "../../components/BottomDock";
import { FadeOut } from "../../components/FadeOut";
import { GlassGroup, GlassSurface } from "../../components/GlassSurface";
import { GoogleSignInButton } from "../../components/GoogleSignInButton";
import { PrimaryButton } from "../../components/PrimaryButton";
import { Text } from "../../components/Text";
import { cornerStyle, corners, innerCorners } from "../../theme/radius";
import { useTheme } from "../../theme/useTheme";
import { NOTHING, Note, PageScroll, Variant, Variants } from "../Demo";

const LONG_NOTE =
  "Ben said the client moved the review to Friday, so the slides are due Thursday and the rest of the schedule slides a day with them.";

export function GlassSurfacePage() {
  const theme = useTheme();
  const behind = {
    gap: theme.space.sm,
    padding: theme.space.lg,
    backgroundColor: theme.tokens.accent,
  };
  return (
    <Variants>
      <Variant name="A capsule, over a coloured page">
        <View style={behind}>
          <GlassSurface radius={theme.radius.capsule} layout={{ height: 44 }} />
        </View>
      </Variant>
      <Variant name="A card with content, and a radius for each corner">
        <View style={behind}>
          <GlassSurface>
            <View style={{ padding: theme.space.lg }}>
              <Text role="body">Reply suggestions sit on glass</Text>
            </View>
          </GlassSurface>
          <GlassSurface
            radius={{
              topLeft: 24,
              topRight: 24,
              bottomRight: 4,
              bottomLeft: 4,
            }}
            layout={{ height: 56 }}
          />
        </View>
      </Variant>
      <Variant name="A group: neighbouring glass in one container">
        <View style={behind}>
          <GlassGroup gap={theme.space.sm}>
            <GlassSurface
              radius={theme.radius.capsule}
              layout={{ height: 44 }}
            />
            <GlassSurface
              radius={theme.radius.capsule}
              layout={{ height: 44 }}
            />
          </GlassGroup>
        </View>
        <Note>
          Android has no glass: an opaque tonal surface, a plain column.
        </Note>
      </Variant>
    </Variants>
  );
}

export function FadeOutPage() {
  const theme = useTheme();
  return (
    <Variants>
      <Variant name="Over text, clear at the top to the page colour at the bottom">
        <View
          style={{
            height: 96,
            overflow: "hidden",
            backgroundColor: theme.tokens.background,
          }}
        >
          <Text role="body">{LONG_NOTE}</Text>
          <View
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              height: 64,
            }}
          >
            <FadeOut to="background" />
          </View>
        </View>
      </Variant>
    </Variants>
  );
}

/** The bottom action as a screen draws it: floating over the page, with the page's content running under it. */
export function BottomActionPage() {
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: "Bottom action" }} />
      <PageScroll floating={160}>
        <Variants>
          <Variant name="Primary only">
            <ActionStack primary={{ label: "Continue", onPress: NOTHING }} />
          </Variant>
          <Variant name="Primary, disabled">
            <ActionStack
              primary={{ label: "Continue", onPress: NOTHING, disabled: true }}
            />
          </Variant>
          <Variant name="With a secondary (glass on iOS, a text button on Android)">
            <ActionStack
              primary={{ label: "Continue", onPress: NOTHING }}
              secondary={{ label: "Skip", onPress: NOTHING }}
            />
          </Variant>
          <Variant name="With a quiet text secondary">
            <ActionStack
              primary={{ label: "Subscribe", onPress: NOTHING }}
              secondary={{
                label: "Restore purchase",
                onPress: NOTHING,
                variant: "text",
              }}
            />
          </Variant>
          <Note>
            The floating action below is the real one: a primary and a
            secondary.
          </Note>
        </Variants>
      </PageScroll>
      <BottomAction
        primary={{ label: "Continue", onPress: NOTHING }}
        secondary={{ label: "Skip", onPress: NOTHING }}
        terms={
          <Text role="caption" color="mutedForeground" center>
            Renews monthly. Cancel any time.
          </Text>
        }
      />
    </View>
  );
}

export function BottomDockPage() {
  return (
    <Variants>
      <Variant name="A terms line over two buttons">
        <BottomDock>
          <Text role="caption" color="mutedForeground" center>
            By continuing you agree to the Terms of Service and Privacy Policy.
          </Text>
          <PrimaryButton label="Continue" onPress={NOTHING} />
        </BottomDock>
      </Variant>
    </Variants>
  );
}

export function AppleSignInButtonPage() {
  const ios = useTheme().platform === "ios";
  // Apple's own button exists on iOS only; Android would warn on every draw.
  if (!ios)
    return (
      <Variants>
        <Note>Apple's own button: iOS only. Android draws none.</Note>
      </Variants>
    );
  return (
    <Variants>
      <Variant name="Ready">
        <AppleSignInButton onPress={NOTHING} />
      </Variant>
      <Variant name="Signing in (disabled, dimmed)">
        <AppleSignInButton disabled onPress={NOTHING} />
      </Variant>
    </Variants>
  );
}

export function GoogleSignInButtonPage() {
  return (
    <Variants>
      <Variant name="Ready">
        <GoogleSignInButton onPress={NOTHING} />
      </Variant>
      <Variant name="Signing in (disabled, dimmed)">
        <GoogleSignInButton disabled onPress={NOTHING} />
      </Variant>
    </Variants>
  );
}

/** A photo bubble: concentric corners, 3 pt inset, with the time pill on the photo. */
export function ConcentricCornersPage() {
  const theme = useTheme();
  const { bubble, bubbleTight } = theme.radius;
  const outer = corners({
    topLeft: bubble,
    topRight: bubble,
    bottomRight: bubble,
    bottomLeft: bubbleTight,
  });
  const photo = innerCorners(
    outer,
    3,
    ["topLeft", "topRight", "bottomRight", "bottomLeft"],
    8,
  );
  const pill = innerCorners(photo, 6, ["bottomRight"], 8);
  return (
    <Variants>
      <Variant name="A photo in a bubble, with the time pill on the photo">
        <View
          style={[
            { backgroundColor: theme.tokens.bubbleIn, padding: 3, width: 220 },
            cornerStyle(outer),
          ]}
        >
          <View
            style={[
              {
                height: 140,
                backgroundColor: theme.tokens.muted,
                alignItems: "flex-end",
                justifyContent: "flex-end",
                padding: 6,
              },
              cornerStyle(photo),
            ]}
          >
            <View
              style={[
                {
                  backgroundColor: theme.tokens.mutedForeground,
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                },
                cornerStyle(pill),
              ]}
            >
              <Text role="micro" color="primaryForeground">
                9:41
              </Text>
            </View>
          </View>
        </View>
      </Variant>
    </Variants>
  );
}
