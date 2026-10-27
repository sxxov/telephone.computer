import { Stack, useLocalSearchParams } from "expo-router";
import { Fragment, useState } from "react";
import {
  ActionArea,
  ChipBar,
  ConversationHeader,
  Surface,
  useBarActions,
  type ActionAreaProps,
  type BarActionsOptions,
} from "../../index";
import {
  ActionAreaScope,
  useActionAreaInset,
} from "../../controls/actionInset";
import { SurfaceContext } from "../../primitives/surfaceContext";
import { pageSurface } from "../../screens/surfaces";
import { useBar } from "../../shell/ShellStack";
import { useTheme } from "../../theme/useTheme";
import { Bleed, NOTHING, Note, PageScroll, Variant, Variants } from "../Demo";
import { CHATS, chatRow, type SampleChat } from "../screens/samples";

const BARS: Readonly<Record<string, BarActionsOptions>> = {
  close: {
    close: NOTHING,
    trailing: [
      { label: "Search", icon: "search", onPress: NOTHING },
      { label: "Done", emphasis: "primary", onPress: NOTHING },
    ],
    menu: {
      accessibilityLabel: "More options",
      items: [
        { key: "newest", label: "Newest first", selected: true, group: "sort" },
        {
          key: "oldest",
          label: "Oldest first",
          selected: false,
          group: "sort",
        },
        { key: "share", label: "Share", icon: "share" },
        { key: "restore", label: "Restore purchase", disabled: true },
        {
          key: "leave",
          label: "Leave Space",
          icon: "trash",
          tone: "destructive",
        },
      ],
      onSelect: NOTHING,
    },
  },
  back: {
    leading: { label: "Back", icon: "back", onPress: NOTHING },
  },
  title: {
    title: (
      <ConversationHeader
        title="Tan family"
        network="whatsapp"
        members="6 members"
        avatar={{ name: "Tan family", kind: "group" }}
        onPress={NOTHING}
        accessibilityLabel="Tan family, 6 members. Open chat settings"
      />
    ),
    trailing: [{ label: "Search this chat", icon: "search", onPress: NOTHING }],
  },
  leading: {
    leading: { label: "Edit", onPress: NOTHING },
    trailing: [
      { label: "New chat", icon: "compose", onPress: NOTHING },
      { label: "New Space", icon: "newGroup", onPress: NOTHING },
    ],
  },
};

const NOTES: Readonly<Record<string, string>> = {
  close:
    "This page's bar: Close; Search and a prominent Done kept apart; a menu with a picked group, a glyph, a disabled and a destructive item.",
  back: "This page's own back (a page with stages): on Android its arrow sits where the system back's does.",
  leading: "This page's bar: a word on the leading side, two glyphs trailing.",
  title:
    "This page's bar: a view in the title's place (the chat's title, which opens its settings) and Search trailing.",
};

/** `?open=leading` shows the second bar, `?open=back` a page's own back, `?open=title` a view in the title's place. */
export function UseBarActionsPage() {
  const { open } = useLocalSearchParams<{ open?: string }>();
  const kind =
    open === "leading" || open === "back" || open === "title" ? open : "close";
  const bar = useBarActions(BARS[kind] ?? { trailing: [] });
  return (
    <Variants>
      {bar}
      <Note>{NOTES[kind] ?? ""}</Note>
      <Note>
        Back is the system's: on a page with a large title, the chevron alone
        (§0 R-8).
      </Note>
    </Variants>
  );
}

const AREAS: Readonly<Record<string, ActionAreaProps>> = {
  primary: { primary: { label: "Continue", onPress: NOTHING } },
  secondary: {
    primary: { label: "Subscribe", onPress: NOTHING },
    secondary: { label: "See all plans", onPress: NOTHING },
  },
  tertiary: {
    primary: { label: "Turn on notifications", onPress: NOTHING },
    secondary: { label: "Not now", emphasis: "tertiary", onPress: NOTHING },
  },
  destructive: {
    primary: { label: "Delete account", tone: "destructive", onPress: NOTHING },
    secondary: {
      label: "Keep account",
      emphasis: "tertiary",
      onPress: NOTHING,
    },
  },
  busy: {
    primary: { label: "Continue", busy: true, onPress: NOTHING },
  },
  disabled: {
    primary: { label: "Continue", disabled: true, onPress: NOTHING },
    secondary: { label: "Skip", emphasis: "tertiary", onPress: NOTHING },
  },
};

/** The page's content, which scrolls clear of the area by the inset the area reports. */
function AreaContent(
  props: r<{ shown: string; onShow: (name: string) => void }>,
) {
  const inset = useActionAreaInset();
  return (
    <PageScroll floating={inset}>
      <Variants>
        <Note>
          One area per screen, at its bottom; pick which one this page shows.
        </Note>
        {/* Filters are scrolling pills (R3-15): one row, so no wrapped rows to space (AD0-32). */}
        <Bleed>
          <ChipBar
            items={Object.keys(AREAS).map((name: string) => ({
              key: name,
              label: name,
            }))}
            selected={props.shown}
            onChange={props.onShow}
            accessibilityLabel="Action areas"
          />
        </Bleed>
        <Variant name="Rows scroll under the area and fade into it, as a list does on a screen">
          <Surface level="raised">
            {CHATS.slice(0, 9).map((chat: r<SampleChat>) => (
              <Fragment key={chat.id}>{chatRow(chat)}</Fragment>
            ))}
          </Surface>
        </Variant>
        <Variant name="Content ends clear of the area and of its fade">
          <Note>The last line of the page sits above the buttons.</Note>
        </Variant>
      </Variants>
    </PageScroll>
  );
}

/**
 * `?open=<name>` starts on one of the areas. The area stands on the page this
 * sample is drawn on, in that page's own tone, as a screen's does: no band
 * of another grey under the buttons, and the page's rows fade into it (AD3-2).
 */
export function ActionAreaPage() {
  const { open } = useLocalSearchParams<{ open?: string }>();
  const bar = useBar();
  const theme = useTheme();
  const [shown, setShown] = useState(
    open !== undefined && open in AREAS ? open : "primary",
  );
  const area = AREAS[shown] ?? AREAS.primary;
  return (
    <ActionAreaScope>
      <Stack.Screen options={{ title: "Action area", ...bar.standard }} />
      <AreaContent shown={shown} onShow={setShown} />
      <SurfaceContext value={pageSurface(theme, "plain")}>
        {area === undefined ? null : <ActionArea {...area} />}
      </SurfaceContext>
    </ActionAreaScope>
  );
}
