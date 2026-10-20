import { useState } from "react";
import {
  ActionTiles,
  BulletList,
  ChoiceCard,
  CodeDisplay,
  IconList,
  ProfileHeader,
  SearchablePickerSheet,
  SelectableList,
  SelectedStrip,
  Button,
  type ActionTilesProps,
  type BulletListProps,
  type ChoiceCardProps,
  type CodeDisplayProps,
  type IconListProps,
  type ProfileHeaderProps,
  type SearchablePickerSheetProps,
  type SelectableListProps,
  type SelectedStripProps,
} from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";

const TILES: ActionTilesProps["actions"] = [
  { key: "search", label: "Search", icon: "search", onPress: NOTHING },
  { key: "mute", label: "Mute", icon: "mute", onPress: NOTHING },
  {
    key: "leave",
    label: "Leave",
    icon: "exit",
    tone: "destructive",
    onPress: NOTHING,
  },
];

const PROFILE: ProfileHeaderProps = {
  name: "Aisha Rahman",
  subtitle: "+60 12-345 6789",
  badge: "whatsapp",
  onPhotoPress: NOTHING,
  actions: TILES,
};

export function ProfileHeaderPage() {
  return (
    <Variants>
      <Variant name="Photo, name, subtitle and actions">
        <ProfileHeader {...PROFILE} />
      </Variant>
      <Variant name="Name alone">
        <ProfileHeader name="Work" />
      </Variant>
    </Variants>
  );
}

export function ActionTilesPage() {
  const tiles: ActionTilesProps = { actions: TILES };
  return (
    <Variants>
      <ActionTiles {...tiles} />
    </Variants>
  );
}

const PEOPLE: SelectableListProps["items"] = [
  { key: "a", name: "Aisha Rahman", subtitle: "WhatsApp", badge: "whatsapp" },
  { key: "b", name: "Ben", subtitle: "Instagram", badge: "instagram" },
  {
    key: "c",
    name: "Chen Wei",
    subtitle: "Messenger",
    badge: "facebook_messenger",
  },
];

export function SelectableListPage() {
  const [picked, setPicked] = useState<readonly string[]>(["a"]);
  const [query, setQuery] = useState("");
  return (
    <SelectableList
      title="Choose chats"
      help="Pick the chats this Space shares."
      items={PEOPLE}
      selected={picked}
      onChange={setPicked}
      selectAllLabel="Select All"
      search={{ value: query, onChange: setQuery, placeholder: "Search" }}
      action={{ primary: { label: "Next", onPress: NOTHING } }}
    />
  );
}

export function SelectedStripPage() {
  const strip: SelectedStripProps = { items: PEOPLE, onRemove: NOTHING };
  return (
    <Variants>
      <SelectedStrip {...strip} />
    </Variants>
  );
}

export function ChoiceCardPage() {
  const [plan, setPlan] = useState("year");
  const cards: readonly ChoiceCardProps[] = [
    {
      title: "Monthly",
      icon: "clock",
      price: "RM 9.90 a month",
      selected: plan === "month",
      onPress: () => setPlan("month"),
    },
    {
      title: "Yearly",
      icon: "star",
      price: "RM 99 a year",
      bullets: ["Two months free", "Up to 50 members"],
      selected: plan === "year",
      onPress: () => setPlan("year"),
    },
  ];
  return (
    <Variants>
      {cards.map((card) => (
        <ChoiceCard key={card.title} {...card} />
      ))}
    </Variants>
  );
}

const CODE: CodeDisplayProps = {
  value: "ABCD-1234",
  copyLabel: "Copy code",
  onCopy: NOTHING,
};

export function CodeDisplayPage() {
  return (
    <Variants>
      <CodeDisplay {...CODE} />
    </Variants>
  );
}

const BENEFITS: IconListProps["items"] = [
  { icon: "lock", text: "Your chats stay on your phone" },
  { icon: "memory", text: "Remembers what matters" },
  { icon: "people", text: "Share with your Space" },
];

export function IconListPage() {
  return (
    <Variants>
      <IconList items={BENEFITS} />
    </Variants>
  );
}

const POINTS: BulletListProps["items"] = [
  "Unlimited Spaces",
  "Up to 50 members",
  "Priority support",
];

export function BulletListPage() {
  return (
    <Variants>
      <BulletList items={POINTS} />
    </Variants>
  );
}

const COUNTRIES: SearchablePickerSheetProps["choices"] = [
  { key: "MY", title: "Malaysia", subtitle: "+60" },
  { key: "SG", title: "Singapore", subtitle: "+65" },
  { key: "ID", title: "Indonesia", subtitle: "+62" },
];

export function SearchablePickerSheetPage() {
  const [open, setOpen] = useState(false);
  const [country, setCountry] = useState("MY");
  const [query, setQuery] = useState("");
  return (
    <Variants>
      <Button label="Choose a country" onPress={() => setOpen(true)} />
      <SearchablePickerSheet
        open={open}
        onDismiss={() => setOpen(false)}
        title="Country"
        choices={COUNTRIES.filter((one) =>
          one.title.toLowerCase().includes(query.toLowerCase()),
        )}
        selected={country}
        onChange={(key) => {
          setCountry(key);
          setOpen(false);
        }}
        search={{ value: query, onChange: setQuery, placeholder: "Search" }}
      />
    </Variants>
  );
}
