import { Stack, useLocalSearchParams } from "expo-router";
import { ScrollView, View } from "react-native";
import { BottomDock } from "../../components/BottomDock";
import { IconTile } from "../../components/IconTile";
import { OverflowMenu } from "../../components/OverflowMenu";
import { PageDots } from "../../components/PageDots";
import { PlainRow } from "../../components/PlainRow";
import { PrimaryButton } from "../../components/PrimaryButton";
import { TabCarousel } from "../../components/TabCarousel";
import { Text } from "../../components/Text";
import { FormRow } from "../../form/FormRow";
import { FormSection } from "../../form/FormSection";
import { useBarButton, useBarTextButton } from "../../shell/BarButton";
import { FirstRunPage } from "../../shell/FirstRunPage";
import {
  largeTitleBar,
  LargeTitleHeader,
  useLargeTitle,
} from "../../shell/LargeTitle";
import { useTheme } from "../../theme/useTheme";
import { NOTHING, Note, PageScroll, Variant, Variants } from "../Demo";

const TABS = [
  { key: "all", label: "All", count: 9 },
  { key: "family", label: "Family", count: 7 },
  { key: "work", label: "Work", count: 1 },
] as const;

/** A first-run page in its three shapes: plain content, a native form, and a dock in place of the buttons. */
export function FirstRunPagePage() {
  const { variant } = useLocalSearchParams<{ variant?: string }>();
  const hero = <IconTile icon="memory" size={96} shape={{ role: "hero" }} />;
  if (variant === "form")
    return (
      <FirstRunPage
        title="Link your chat apps"
        subtitle="Choose the apps whose chats you want help with."
        illustration={hero}
        actions={{
          primary: { label: "Continue", onPress: NOTHING },
          secondary: { label: "Not now", onPress: NOTHING, variant: "text" },
        }}
        note="Your messages are read on this phone. Deep link ?variant=form."
        form={
          <FormSection title="Chat apps">
            <FormRow
              title="WhatsApp"
              subtitle="Not linked"
              leading={<IconTile tone={{ network: "whatsapp" }} />}
              chevron
              onPress={NOTHING}
            />
            <FormRow
              title="Instagram"
              subtitle="Not linked"
              leading={<IconTile tone={{ network: "instagram" }} />}
              chevron
              onPress={NOTHING}
            />
          </FormSection>
        }
      />
    );
  if (variant === "dock")
    return (
      <FirstRunPage
        title="Welcome"
        subtitle="Reply ideas for the chats you already have."
        skip={{ label: "Skip", onPress: NOTHING }}
        pager={<PageDots count={3} current={0} onSelect={NOTHING} />}
        dock={
          <BottomDock>
            <Text role="caption" color="mutedForeground" center>
              Deep link ?variant=dock: a dock in place of the buttons.
            </Text>
            <PrimaryButton label="Get started" onPress={NOTHING} />
          </BottomDock>
        }
      >
        <Text role="body">
          A page of plain content: its words, a picture and its note scroll
          together under the bar.
        </Text>
      </FirstRunPage>
    );
  return (
    <FirstRunPage
      title="How it works"
      subtitle="Your chats stay on this phone; reply ideas come from what you share."
      illustration={hero}
      skip={{ label: "Skip", onPress: NOTHING }}
      actions={{
        primary: { label: "Continue", onPress: NOTHING },
        secondary: { label: "Back", onPress: NOTHING },
      }}
      note="Deep links ?variant=form and ?variant=dock show the other two shapes."
    >
      <Text role="body">Plain content between the words and the note.</Text>
    </FirstRunPage>
  );
}

/** Android's large title over a list: it collapses into the bar as the list scrolls, and the tabs stay. */
export function LargeTitleHeaderPage() {
  const theme = useTheme();
  const large = useLargeTitle(null);
  return (
    <View
      style={{
        flex: 1,
        overflow: "hidden",
        backgroundColor: theme.tokens.backgroundList,
      }}
    >
      <Stack.Screen
        options={{
          title: "Large title header",
          ...largeTitleBar(theme, "Chats", large.collapsed),
        }}
      />
      <ScrollView
        onScroll={large.onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingTop: large.inset }}
      >
        {Array.from({ length: 24 }, (_, index: number) => (
          <PlainRow
            key={index}
            title={`Chat ${String(index + 1)}`}
            subtitle="Scroll: the title collapses into the bar"
            divider="icon"
            onPress={NOTHING}
          />
        ))}
      </ScrollView>
      <LargeTitleHeader title="Chats" state={large}>
        <View style={{ paddingTop: theme.space.xs }}>
          <TabCarousel
            label="Chat views"
            tabs={TABS}
            selected="all"
            onSelect={NOTHING}
          />
        </View>
      </LargeTitleHeader>
    </View>
  );
}

const MENU = [
  { key: "restore", label: "Restore purchase" },
  { key: "help", label: "Help" },
] as const;

/** The bar buttons of a screen: an icon button, words, and on Android the kit's overflow menu, in this page's own bar. */
export function BarButtonPage() {
  const android = useTheme().platform === "android";
  const icon = useBarButton({
    label: "Compose",
    icon: "compose",
    onPress: NOTHING,
  });
  const word = useBarTextButton({ label: "Done", onPress: NOTHING });
  const off = useBarTextButton({
    label: "Save",
    onPress: NOTHING,
    disabled: true,
  });
  return (
    <PageScroll>
      <Stack.Toolbar placement="right">
        {icon}
        {word}
        {android && (
          <OverflowMenu
            inBar
            label="More options"
            items={MENU}
            onSelect={NOTHING}
          />
        )}
      </Stack.Toolbar>
      <Stack.Toolbar placement="left">{off}</Stack.Toolbar>
      <Variants>
        <Variant name="In this page's bar">
          <Text role="body">
            Right: a Compose icon button, a Done text button and, on Android, an
            overflow menu. Left: Save, disabled.
          </Text>
        </Variant>
        <Note>
          The system draws the buttons: glass on iOS, the top app bar's on
          Android. iOS draws a bar menu with the toolbar's own menu element.
        </Note>
      </Variants>
    </PageScroll>
  );
}
