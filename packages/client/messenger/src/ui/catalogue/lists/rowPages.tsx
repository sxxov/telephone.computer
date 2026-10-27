import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ListSection,
  Row,
  SelectionMark,
  useSignOutLook,
  type ListSectionProps,
  type RowProps,
  type SelectionMarkProps,
} from "../../index";
import { Text } from "../../primitives/Text";
import { useTheme } from "../../theme/useTheme";
import { Cluster, NOTHING, Variant } from "../Demo";
import { sampleWhen } from "../sampleTime";

/**
 * A list page as a screen draws one: full width on the page's surface, so a
 * full-bleed list and a group inside the screen margins show as they will.
 */
function ListPage(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: theme.color.surface.screen.base }}
      contentContainerStyle={{
        paddingBottom: theme.spacing[10] + insets.bottom,
      }}
    >
      {props.children}
    </ScrollView>
  );
}

/** A name over a block of rows, in the screen margin. */
function Block(props: r<{ name: string; children: ReactNode }>) {
  const theme = useTheme();
  return (
    <View style={{ marginTop: theme.layout.section }}>
      <View
        style={{
          paddingHorizontal: theme.layout.screenMargins.list,
          paddingBottom: theme.layout.item,
        }}
      >
        <Text textStyle="caption" tone="secondary">
          {props.name}
        </Text>
      </View>
      {props.children}
    </View>
  );
}

/** Rows one under another with their places in one group, as a virtualised list passes them. */
function Plain(props: r<{ rows: readonly (RowProps & { key: string })[] }>) {
  return (
    <>
      {props.rows.map(({ key, ...row }) => (
        <Row key={key} {...row} />
      ))}
    </>
  );
}

const SWIPE: RowProps["swipe"] = [
  { key: "read", label: "Read", icon: "check", onPress: NOTHING },
  {
    key: "delete",
    label: "Delete",
    icon: "trash",
    tone: "destructive",
    onPress: NOTHING,
  },
];

const CHATS: readonly (RowProps & { key: string })[] = [
  {
    key: "family",
    density: "chat",
    title: "Family",
    subtitle: "see you at 8, and bring the cake from the shop on the corner",
    subtitleLead: "Aisha",
    lines: 2,
    leading: { kind: "avatar", name: "Family", badge: "whatsapp", group: true },
    meta: { time: sampleWhen(0, 9, 41), badge: 2 },
    onPress: NOTHING,
  },
  {
    key: "ben",
    density: "chat",
    title: "Ben Tan",
    titleNote: "~Ben",
    subtitle: "Photo",
    leading: { kind: "avatar", name: "Ben Tan", badge: "instagram" },
    meta: { time: sampleWhen(1, 18, 20) },
    swipe: SWIPE,
    onPress: NOTHING,
  },
  {
    key: "work",
    density: "chat",
    title: "Ben",
    titleAccount: "Work phone",
    subtitle: "Thanks, I will collect it this evening",
    leading: { kind: "avatar", name: "Ben", badge: "whatsapp" },
    meta: { time: sampleWhen(10, 16, 5) },
    onPress: NOTHING,
  },
  {
    key: "mei",
    density: "chat",
    title: "Mei Ling",
    subtitle: "Thanks!",
    leading: { kind: "avatar", name: "Mei Ling" },
    meta: { time: sampleWhen(7, 12, 5), badge: 12 },
    onPress: NOTHING,
  },
];

/** The chat density, full bleed (iOS's plain chat list) and as a group's segments; and full-bleed people. */
export function RowPage() {
  return (
    <ListPage>
      <Block name="Chat, full bleed: time, count, two-line preview, swipe">
        <Plain rows={CHATS} />
      </Block>
      <Block name="Chat, in a group">
        <ListSection>
          {CHATS.map(({ key, ...row }) => (
            <Row key={key} {...row} />
          ))}
        </ListSection>
      </Block>
      <Block name="Contact, full bleed; the second is disabled">
        <Row
          density="contact"
          title="Aisha"
          subtitle="On Instagram"
          leading={{ kind: "avatar", name: "Aisha", badge: "instagram" }}
          onPress={NOTHING}
        />
        <Row
          density="contact"
          title="Daniel"
          leading={{ kind: "avatar", name: "Daniel" }}
          disabled
          onPress={NOTHING}
        />
      </Block>
    </ListPage>
  );
}

const MARKS: readonly (SelectionMarkProps & { name: string })[] = [
  { name: "Single, chosen", kind: "single", selected: true },
  { name: "Single", kind: "single", selected: false },
  { name: "Multiple, chosen", kind: "multi", selected: true },
  { name: "Multiple", kind: "multi", selected: false },
  { name: "Disabled", kind: "multi", selected: true, disabled: true },
];

const PEOPLE = ["Aisha", "Ben", "Chen Wei"];

/** The marks alone, then placed by the kit in people's rows (§0 R-5). */
export function SelectionMarkPage() {
  const theme = useTheme();
  const [picked, setPicked] = useState<readonly string[]>(["Aisha"]);
  const [one, setOne] = useState("Ben");
  const toggle = (name: string) =>
    setPicked((before: readonly string[]) =>
      before.includes(name)
        ? before.filter((other: string) => other !== name)
        : [...before, name],
    );
  return (
    <ListPage>
      <Block name="The marks">
        <View style={{ paddingHorizontal: theme.layout.screenMargins.list }}>
          <Cluster>
            {MARKS.map(({ name, ...mark }) => (
              <Variant key={name} name={name}>
                <SelectionMark {...mark} />
              </Variant>
            ))}
          </Cluster>
        </View>
      </Block>
      <Block name="Multiple choice: a leading round check on iOS, a leading checkbox on Android">
        <ListSection>
          {PEOPLE.map((name: string) => (
            <Row
              key={name}
              density="contact"
              title={name}
              subtitle="WhatsApp"
              leading={{ kind: "avatar", name, badge: "whatsapp" }}
              selection={{ kind: "multi", selected: picked.includes(name) }}
              onPress={() => toggle(name)}
            />
          ))}
        </ListSection>
      </Block>
      <Block name="Single choice: a radio on both">
        <ListSection>
          {PEOPLE.map((name: string) => (
            <Row
              key={name}
              density="contact"
              title={name}
              leading={{ kind: "avatar", name }}
              selection={{ kind: "single", selected: one === name }}
              onPress={() => setOne(name)}
            />
          ))}
        </ListSection>
      </Block>
    </ListPage>
  );
}

const ACCOUNT: Omit<ListSectionProps, "children"> = {
  title: "Account",
  footer: "Signed in with Apple.",
};

/** Groups of setting rows under their titles and notes: every leading and trailing kind, and the tones. */
export function ListSectionPage() {
  const signOut = useSignOutLook();
  return (
    <ListPage>
      <ListSection {...ACCOUNT}>
        <Row
          density="setting"
          title="Notifications"
          leading={{ kind: "icon", icon: "bell" }}
          trailing={{ kind: "chevron" }}
          onPress={NOTHING}
        />
        <Row
          density="setting"
          title="Storage"
          subtitle="Photos and files"
          leading={{ kind: "icon", icon: "document" }}
          trailing={{ kind: "value", value: "1.2 GB" }}
          onPress={NOTHING}
        />
        <Row
          density="setting"
          title="Requests"
          leading={{ kind: "tile", icon: "requests" }}
          meta={{ badge: 3 }}
          onPress={NOTHING}
        />
        <Row
          density="setting"
          title="Instagram"
          subtitle="Linked"
          leading={{ kind: "logo", network: "instagram" }}
          trailing={{
            kind: "button",
            label: "Unlink",
            tone: "destructive",
            onPress: NOTHING,
          }}
        />
      </ListSection>
      {/* The tones as Settings draws them: Sign out by `useSignOutLook` (AD0-98), a loss in red, each with its tile. */}
      <ListSection title="Tones">
        <Row
          density="setting"
          title="Sign out"
          tone={signOut.tone}
          leading={{ kind: "tile", icon: "exit", tone: signOut.tile }}
          onPress={NOTHING}
        />
        <Row
          density="setting"
          title="Delete account"
          tone="destructive"
          leading={{ kind: "tile", icon: "trash", tone: "destructive" }}
          onPress={NOTHING}
        />
        <Row
          density="setting"
          title="Export"
          disabled
          leading={{ kind: "tile", icon: "share", tone: "neutral" }}
          onPress={NOTHING}
        />
      </ListSection>
      <ListSection title="One row">
        <Row
          density="contact"
          title="Aisha"
          leading={{ kind: "avatar", name: "Aisha" }}
          onPress={NOTHING}
        />
      </ListSection>
    </ListPage>
  );
}
