import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import {
  ActionTiles,
  BulletList,
  Button,
  ChoiceCard,
  CodeDisplay,
  IconList,
  pickers,
  ProfileHeader,
  ProfileHeaderSkeleton,
  SearchablePickerSheet,
  Shimmer,
  type ActionTilesProps,
  type BulletListProps,
  type ChoiceCardProps,
  type CodeDisplayProps,
  type IconListProps,
  type ProfileHeaderProps,
  type SearchablePickerSheetProps,
} from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";
import { OnGroupedPage } from "../primitives/layoutPages";

type Tile = ActionTilesProps["actions"][number];

const SEARCH: Tile = {
  key: "search",
  label: "Search",
  icon: "search",
  onPress: NOTHING,
};
const MUTE: Tile = {
  key: "mute",
  label: "Mute",
  icon: "mute",
  onPress: NOTHING,
};
const OPEN: Tile = {
  key: "open",
  label: "Open in app",
  icon: "openInApp",
  onPress: NOTHING,
};

const CHAT: ProfileHeaderProps = {
  name: "Tan family",
  subtitle: "6 members",
  badge: "whatsapp",
  kind: "group",
  actions: [SEARCH, MUTE, OPEN],
};

export function ProfileHeaderPage() {
  return (
    <Variants>
      <Variant name="A group chat: its shape, network, members and three actions">
        <ProfileHeader {...CHAT} />
      </Variant>
      <Variant name="A photo you can change, two actions">
        <ProfileHeader
          name="Aisha Rahman"
          subtitle="Signed in with Apple"
          onPhotoPress={NOTHING}
          actions={[
            SEARCH,
            { key: "mute", label: "Unmute", icon: "bell", onPress: NOTHING },
          ]}
        />
      </Variant>
      <Variant name="A Space: its icon you can change, members and actions">
        <ProfileHeader
          name="Family"
          subtitle="4 members"
          spaceLook={{ icon: "home", tone: 0 }}
          onPhotoPress={NOTHING}
          actions={[
            SEARCH,
            {
              key: "invite",
              label: "Invite",
              icon: "invite",
              onPress: NOTHING,
            },
          ]}
        />
      </Variant>
      <Variant name="Name alone">
        <ProfileHeader name="Work" />
      </Variant>
      <Variant name="A Space's header, read, and the placeholder it replaces (the same size)">
        <ProfileHeader
          name="Family"
          subtitle="4 members"
          spaceLook={{ icon: "home", tone: 0 }}
          actions={[
            SEARCH,
            {
              key: "invite",
              label: "Invite",
              icon: "invite",
              onPress: NOTHING,
            },
          ]}
        />
        <ProfileHeaderSkeleton actions={2} space />
      </Variant>
    </Variants>
  );
}

/**
 * The profile's action tiles, on the grouped page they live on (Chat Settings, a Space): every variant sits on it, so
 * the tiles are the raised step of the rows beside them, lighter than the page in both looks (T14). No frame offers
 * them on the plain page, where nothing is lighter than the page.
 */
export function ActionTilesPage() {
  return (
    <OnGroupedPage>
      <Variants>
        <Variant name="Three actions">
          <ActionTiles actions={[SEARCH, MUTE, OPEN]} />
        </Variant>
        <Variant name="Two actions">
          <ActionTiles actions={[SEARCH, MUTE]} />
        </Variant>
        <Variant name="Four, one off and one destructive">
          <ActionTiles
            actions={[
              SEARCH,
              MUTE,
              {
                key: "invite",
                label: "Invite",
                icon: "invite",
                disabled: true,
                onPress: NOTHING,
              },
              {
                key: "exit",
                label: "Exit",
                icon: "exit",
                tone: "destructive",
                onPress: NOTHING,
              },
            ]}
          />
        </Variant>
      </Variants>
    </OnGroupedPage>
  );
}

const SPACE_FEATURES: BulletListProps["items"] = [
  "Shared memories across members",
  "Reply suggestions from shared memories",
  "Up to 10 members",
];

const UNPRICED: ChoiceCardProps = {
  title: "Family",
  price: "Price shown by the store",
  selected: false,
  disabled: true,
  onPress: NOTHING,
};

/** A plan card whose price the store has not answered for 2.5 s, then has: the placeholder is replaced by the words in place. */
function ArrivingPrice() {
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArrived(true), 2500);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Shimmer label="Loading prices">
      <ChoiceCard
        title="Team"
        icon="space"
        {...(arrived ? { price: "RM 39.90 a month" } : { priceLoading: true })}
        bullets={SPACE_FEATURES}
        selected={false}
        onPress={NOTHING}
      />
    </Shimmer>
  );
}

export function ChoiceCardPage() {
  const [plan, setPlan] = useState("space");
  return (
    <Variants>
      <Variant name="Two plans, one chosen (the chosen fill and the radio)">
        <ChoiceCard
          title="Space"
          icon="space"
          price="RM 19.90 a month"
          bullets={SPACE_FEATURES}
          selected={plan === "space"}
          onPress={() => setPlan("space")}
        />
        <ChoiceCard
          title="Space Plus"
          icon="star"
          price="RM 39.90 a month"
          bullets={[
            "Up to 50 members",
            "Up to 20,000 memories",
            "Refine any suggestion with a prompt",
          ]}
          selected={plan === "plus"}
          onPress={() => setPlan("plus")}
        />
      </Variant>
      <Variant name="The price: the store's words, then the placeholder it replaces (the same card)">
        <Shimmer label="Loading prices">
          <ChoiceCard
            title="Team"
            icon="space"
            price="RM 39.90 a month"
            bullets={SPACE_FEATURES}
            selected={false}
            onPress={NOTHING}
          />
          <ChoiceCard
            title="Team"
            icon="space"
            priceLoading
            bullets={SPACE_FEATURES}
            selected={false}
            onPress={NOTHING}
          />
        </Shimmer>
      </Variant>
      <Variant name="The price arrives (2.5 s): the placeholder, then the store's words in the same card">
        <ArrivingPrice />
      </Variant>
      <Variant name="No glyph, no features, off">
        <ChoiceCard {...UNPRICED} />
      </Variant>
      <Variant name="The plan a Space is on, summed up">
        <ChoiceCard
          title="Personal"
          icon="person"
          price="RM 9.90 a month"
          bullets={["1 seat, just you", "50,000 AI-memorised messages a month"]}
          current
        />
      </Variant>
    </Variants>
  );
}

const UNTIMED: CodeDisplayProps = {
  value: "ABCD-1234",
  copyLabel: "Copy code",
};

/** The code's deadline: 2 minutes 41 seconds after the page opened. */
const EXPIRES_IN_MS = 161_000;

export function CodeDisplayPage() {
  const [opened] = useState(Date.now);
  const [copies, setCopies] = useState(0);
  return (
    <Variants>
      <Variant name={`With its countdown (copied ${String(copies)} times)`}>
        <CodeDisplay
          value="K7Q2-9XMB"
          copyLabel="Copy code"
          onCopy={() => setCopies((count: number) => count + 1)}
          expiresAt={opened + EXPIRES_IN_MS}
        />
      </Variant>
      <Variant name="Expired">
        <CodeDisplay
          value="K7Q2-9XMB"
          copyLabel="Copy code"
          expiresAt={opened - 1}
        />
      </Variant>
      <Variant name="No deadline">
        <CodeDisplay {...UNTIMED} />
      </Variant>
    </Variants>
  );
}

const BENEFITS: IconListProps["items"] = [
  { icon: "memory", text: "Share memories with family or teammates" },
  {
    icon: "wand",
    text: "Better reply suggestions from what your Space knows",
  },
  { icon: "lock", text: "Only memories are kept, never your messages" },
];

export function IconListPage() {
  return (
    <Variants>
      <Variant name="Benefits">
        <IconList items={BENEFITS} />
      </Variant>
      <Variant name="Benefits that are the page's point: hero glyphs">
        <IconList items={BENEFITS} size="hero" />
      </Variant>
      <Variant name="Facts, one with a detail">
        <IconList
          items={[
            { icon: "lock", text: "Only a sign-in token stays on this phone" },
            {
              icon: "chats",
              text: "Memories come only from chats you choose",
              detail:
                "Those chats are processed to make memories, then discarded.",
            },
          ]}
        />
      </Variant>
    </Variants>
  );
}

export function BulletListPage() {
  return (
    <Variants>
      <Variant name="A plan's features">
        <BulletList items={SPACE_FEATURES} />
      </Variant>
    </Variants>
  );
}

const COUNTRIES: SearchablePickerSheetProps["choices"] = [
  ["MY", "Malaysia", "+60"],
  ["SG", "Singapore", "+65"],
  ["ID", "Indonesia", "+62"],
  ["TH", "Thailand", "+66"],
  ["PH", "Philippines", "+63"],
  ["VN", "Vietnam", "+84"],
  ["BN", "Brunei", "+673"],
  ["AU", "Australia", "+61"],
  ["GB", "United Kingdom", "+44"],
  ["US", "United States", "+1"],
  ["IN", "India", "+91"],
  ["CN", "China", "+86"],
].map(([key = "", title = "", value = ""]) => ({ key, title, value }));

/** `?open=sheet` opens the sheet with the page. */
export function SearchablePickerSheetPage() {
  const { open: initial } = useLocalSearchParams<{ open?: string }>();
  const [open, setOpen] = useState(initial === "sheet");
  const [country, setCountry] = useState("MY");
  const [query, setQuery] = useState("");
  const typed = query.trim().toLowerCase();
  return (
    <Variants>
      <Variant name={`Chosen: ${country} (deep link ?open=sheet)`}>
        <Button label="Choose a country" onPress={() => setOpen(true)} />
      </Variant>
      <Variant name="Asked from anywhere, a form's row included (pickers.pick)">
        <Button
          label="Pick through the host"
          onPress={() =>
            void pickers
              .pick({
                title: "Country",
                choices: COUNTRIES,
                selected: country,
                placeholder: "Search countries",
                empty: "No countries match your search.",
              })
              .then((key: string | null) => {
                if (key !== null) setCountry(key);
              })
          }
        />
      </Variant>
      <SearchablePickerSheet
        open={open}
        onDismiss={() => setOpen(false)}
        title="Country"
        choices={COUNTRIES.filter((one) =>
          one.title.toLowerCase().includes(typed),
        )}
        selected={country}
        onChange={(key: string) => {
          setCountry(key);
          setOpen(false);
        }}
        search={{
          value: query,
          onChange: setQuery,
          placeholder: "Search countries",
        }}
        empty="No countries match your search."
      />
    </Variants>
  );
}
