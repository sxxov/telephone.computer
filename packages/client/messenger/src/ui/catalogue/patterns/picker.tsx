import type { SourceNetwork } from "@common/contracts/source";
import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import {
  Art,
  SelectableList,
  SelectedStrip,
  type SelectableListProps,
  type SelectedStripProps,
} from "../../index";
import { useBar } from "../../shell/ShellStack";
import { useTheme } from "../../theme/useTheme";
import { NOTHING, Variant, Variants } from "../Demo";

type Item = SelectableListProps["items"][number];

const SAMPLE: readonly (readonly [string, string, SourceNetwork])[] = [
  ["Aisha Rahman", "WhatsApp", "whatsapp"],
  ["Ahmad Faiz", "Instagram", "instagram"],
  ["Badminton Club", "WhatsApp group", "whatsapp"],
  ["Ben Ong", "Messenger", "facebook_messenger"],
  ["Chen Wei", "WhatsApp", "whatsapp"],
  ["Family", "WhatsApp group", "whatsapp"],
  ["Mum", "WhatsApp", "whatsapp"],
  ["Project Phoenix", "WhatsApp group", "whatsapp"],
  ["Sarah Lim", "Instagram", "instagram"],
  ["Tan family", "WhatsApp group", "whatsapp"],
  ["Work team", "Messenger group", "facebook_messenger"],
];

// A group chat takes the group's shape on Android (its subtitle says "group").
const CHATS: readonly Item[] = SAMPLE.map(([name, subtitle, badge]) => ({
  key: name,
  name,
  subtitle,
  badge,
  kind: subtitle.endsWith("group") ? "group" : "person",
  group: name.charAt(0),
}));

/** The states a deep link opens: `?state=none|single|notready|empty|loading|all` (picked by default). */
type PickerState =
  "picked" | "none" | "single" | "notready" | "empty" | "loading" | "all";

const STATES: Record<PickerState, { picked: readonly string[] }> = {
  picked: { picked: ["Mum", "Badminton Club", "Aisha Rahman"] },
  none: { picked: [] },
  single: { picked: ["Family"] },
  notready: { picked: [] },
  empty: { picked: [] },
  loading: { picked: [] },
  all: { picked: CHATS.map((chat: r<Item>) => chat.key) },
};

function stateOf(param: string | undefined): PickerState {
  return param !== undefined && param in STATES
    ? (param as PickerState)
    : "picked";
}

/** Forward lists the chat the message came from, off (a `disabled` item) and saying so. */
function forwardItems(chats: readonly r<Item>[]): readonly Item[] {
  return chats.map((chat: r<Item>): Item =>
    chat.key === "Mum"
      ? { ...chat, subtitle: "The message is from this chat", disabled: true }
      : chat,
  );
}

/** What the list says for a state: nothing, no match, or reading. */
function statusOf(state: PickerState): SelectableListProps["status"] {
  if (state === "empty")
    return { state: "empty", label: "No chats match your search." };
  if (state === "loading") return { state: "loading", label: "Reading chats" };
  return undefined;
}

export function SelectableListPage() {
  const theme = useTheme();
  const bar = useBar();
  const state = stateOf(useLocalSearchParams<{ state?: string }>().state);
  const [picked, setPicked] = useState(STATES[state].picked);
  const [all, setAll] = useState(state === "all");
  const [query, setQuery] = useState(state === "empty" ? "zebra" : "");
  // Forward: one chat at a time; `notready` has its chats off while the message waits for its file.
  const notReady = state === "notready";
  const single = state === "single" || notReady;
  const status = statusOf(state);
  const chats = single ? forwardItems(CHATS) : CHATS;
  const items = state === "empty" || state === "loading" ? [] : chats;
  return (
    <View style={{ flex: 1, backgroundColor: theme.color.surface.screen.base }}>
      <Stack.Screen options={{ title: "", ...bar.grouped }} />
      <SelectableList
        title={single ? "Forward to" : "Choose Chats"}
        {...(single
          ? {}
          : {
              help: "Your Space makes its memories from the chats you pick here. Members see those memories, never the messages.",
              stripPlaceholder: "Chats you pick show here.",
              selectAll: {
                label: "Select all chats",
                caption: "Includes chats you link later",
                selected: all,
                onChange: (on: boolean) => {
                  setAll(on);
                  setPicked(on ? CHATS.map((chat: r<Item>) => chat.key) : []);
                },
              },
            })}
        items={items}
        selected={picked}
        onChange={(next: readonly string[]) => {
          setAll(false);
          setPicked(next);
        }}
        {...(single ? { max: 1 } : {})}
        {...(notReady
          ? { disabled: true, help: "Getting the file ready…" }
          : {})}
        search={{
          value: query,
          onChange: setQuery,
          placeholder: "Search chats",
        }}
        {...(status === undefined ? {} : { status })}
        action={{
          primary: {
            label: single ? "Forward" : "Continue",
            onPress: NOTHING,
            disabled: picked.length === 0,
          },
        }}
      />
    </View>
  );
}

const NONE_PICKED: SelectedStripProps = {
  items: [],
  onRemove: NOTHING,
  placeholder: "Chats you pick show here.",
};

export function SelectedStripPage() {
  const [picked, setPicked] = useState(
    CHATS.slice(0, 6).map((chat: r<Item>) => chat.key),
  );
  return (
    <Variants>
      <Variant name="Picks (press one to take it out)">
        <SelectedStrip
          items={CHATS.filter((chat: r<Item>) => picked.includes(chat.key))}
          onRemove={(key: string) =>
            setPicked(picked.filter((one: string) => one !== key))
          }
          placeholder="Chats you pick show here."
        />
      </Variant>
      <Variant name="Nothing picked: the placeholder keeps the strip's height">
        <SelectedStrip {...NONE_PICKED} />
      </Variant>
    </Variants>
  );
}

const { ArtFrame, Rings, Bubble, Disc, AppLogo, Panel, Row, InlineDisc, Bar } =
  Art;

export function ArtPage() {
  return (
    <Variants>
      <Variant name="Rings, bubbles, discs and an app's logo">
        <ArtFrame>
          <Rings fill="tint" />
          <Bubble place={{ left: 0, top: 34, width: 130 }} lines={[70]} />
          <Bubble
            place={{ left: 222, top: 196, width: 128 }}
            lines={[64]}
            mine
          />
          <Disc
            place={{ left: 127, top: 92 }}
            size={96}
            icon="memory"
            fill="tint"
            hero
          />
          <AppLogo place={{ left: 40, top: 200 }} network="whatsapp" />
        </ArtFrame>
      </Variant>
      <Variant name="A panel holding a row of a disc and text bars">
        <ArtFrame>
          <Panel place={{ left: 40, top: 90, width: 270 }}>
            <Row gap={12} center>
              <InlineDisc size={36} fill="avatar" />
              <Bar width={150} strong />
            </Row>
            <Bar width={200} />
          </Panel>
        </ArtFrame>
      </Variant>
      <Variant name="People with an app's badge, a phone's screen with messages and a glyph">
        <ArtFrame>
          <Panel
            place={{ left: 0, top: 0, width: 140, height: 280 }}
            radius={34}
            padding={8}
          >
            <Art.Screen>
              <Art.Message width={76} />
              <Art.Message width={64} mine />
              <Art.Glyph icon="lock" size={28} />
            </Art.Screen>
          </Panel>
          <Panel place={{ left: 170, top: 76, width: 170 }} gap={12}>
            <Row gap={12} center>
              <Art.Person size={36} network="whatsapp" />
              <Bar width={80} strong />
            </Row>
            <Art.People count={3} size={28} />
          </Panel>
        </ArtFrame>
      </Variant>
    </Variants>
  );
}
