import {
  Button,
  IconButton,
  LinkText,
  Surface,
  Text,
  type ButtonProps,
  type IconButtonProps,
  type LinkTextProps,
} from "../../index";
import { Cluster, NOTHING, Variant, Variants } from "../Demo";

type Row = { name: string; buttons: readonly ButtonProps[] };

const press = { onPress: NOTHING } as const;

/** Every emphasis at every size, with an icon, destructive, busy and disabled. */
const BUTTON_ROWS: readonly Row[] = [
  {
    name: "Primary, large (the bottom action)",
    buttons: [
      { label: "Continue", emphasis: "primary", size: "large", ...press },
    ],
  },
  {
    name: "Primary: medium, small, with an icon",
    buttons: [
      { label: "Subscribe", emphasis: "primary", ...press },
      { label: "Refine", emphasis: "primary", size: "small", ...press },
      { label: "Add", emphasis: "primary", icon: "add", ...press },
    ],
  },
  {
    name: "Secondary, large",
    buttons: [{ label: "See all plans", size: "large", ...press }],
  },
  {
    name: "Secondary: medium, small, with an icon (+ Link)",
    buttons: [
      { label: "Retry", ...press },
      { label: "Invite", size: "small", ...press },
      { label: "Link", icon: "add", size: "small", ...press },
    ],
  },
  {
    name: "Tertiary: medium, small (drawn as the secondary on iOS, §0 R-3)",
    buttons: [
      { label: "Restore purchase", emphasis: "tertiary", ...press },
      { label: "Copy code", emphasis: "tertiary", size: "small", ...press },
    ],
  },
  {
    name: "Destructive: primary, secondary, small with an icon",
    buttons: [
      { label: "Delete", emphasis: "primary", tone: "destructive", ...press },
      { label: "Revoke", tone: "destructive", size: "small", ...press },
      // The one Clear of the kit (R3-58, AD0-5): the small secondary, red, with its glyph.
      {
        label: "Clear",
        tone: "destructive",
        icon: "trash",
        size: "small",
        ...press,
      },
    ],
  },
  {
    name: "Busy",
    buttons: [
      { label: "Saving", emphasis: "primary", busy: true, ...press },
      { label: "Linking", size: "small", busy: true, ...press },
    ],
  },
  {
    // The busy button is as wide as its label was: each pair is the same button, labelled and busy (K-5).
    name: "Labelled beside busy: primary, secondary",
    buttons: [
      { label: "Saving", emphasis: "primary", ...press },
      { label: "Saving", emphasis: "primary", busy: true, ...press },
      { label: "Linking", ...press },
      { label: "Linking", busy: true, ...press },
    ],
  },
  {
    name: "Disabled",
    buttons: [
      { label: "Continue", emphasis: "primary", disabled: true, ...press },
      { label: "Invite", size: "small", disabled: true, ...press },
      {
        label: "Restore",
        emphasis: "tertiary",
        disabled: true,
        ...press,
      },
    ],
  },
];

export function ButtonPage() {
  return (
    <Variants>
      {BUTTON_ROWS.map((row: r<Row>) => (
        <Variant key={row.name} name={row.name}>
          <Cluster>
            {row.buttons.map((button: r<ButtonProps>) => (
              <Button
                key={`${button.label}${button.busy === true ? " busy" : ""}`}
                {...button}
                {...(button.size === "large"
                  ? { layout: { flex: "fill" } }
                  : {})}
              />
            ))}
          </Cluster>
        </Variant>
      ))}
      <Variant name="On a raised group (white on iOS): secondary, small, disabled">
        <Surface level="raised" shape="card" padding="item">
          <Cluster>
            <Button label="Retry" {...press} />
            <Button label="Invite" size="small" {...press} />
            <Button label="Continue" disabled {...press} />
          </Cluster>
        </Surface>
      </Variant>
    </Variants>
  );
}

type IconRow = { name: string; buttons: readonly IconButtonProps[] };

const ICON_ROWS: readonly IconRow[] = [
  {
    name: "Primary (Send): medium, small",
    buttons: [
      {
        icon: "send",
        accessibilityLabel: "Send",
        emphasis: "primary",
        ...press,
      },
      {
        icon: "send",
        accessibilityLabel: "Send now",
        emphasis: "primary",
        size: "small",
        ...press,
      },
    ],
  },
  {
    name: "Secondary (the default; Fill, R3-27): medium, small",
    buttons: [
      { icon: "insert", accessibilityLabel: "Fill", ...press },
      { icon: "more", accessibilityLabel: "More", size: "small", ...press },
    ],
  },
  {
    name: "Tertiary (the glyph alone): medium, small",
    buttons: [
      {
        icon: "close",
        accessibilityLabel: "Close",
        emphasis: "tertiary",
        ...press,
      },
      {
        icon: "clear",
        accessibilityLabel: "Clear text",
        emphasis: "tertiary",
        size: "small",
        ...press,
      },
    ],
  },
  {
    name: "Destructive: primary, secondary, tertiary",
    buttons: [
      {
        icon: "trash",
        accessibilityLabel: "Delete",
        emphasis: "primary",
        tone: "destructive",
        ...press,
      },
      {
        icon: "trash",
        accessibilityLabel: "Delete chat",
        tone: "destructive",
        ...press,
      },
      {
        icon: "trash",
        accessibilityLabel: "Remove",
        emphasis: "tertiary",
        tone: "destructive",
        ...press,
      },
    ],
  },
  {
    name: "Busy, disabled",
    buttons: [
      {
        icon: "send",
        accessibilityLabel: "Sending",
        emphasis: "primary",
        busy: true,
        ...press,
      },
      {
        icon: "send",
        accessibilityLabel: "Send, disabled",
        emphasis: "primary",
        disabled: true,
        ...press,
      },
      {
        icon: "add",
        accessibilityLabel: "Attach, disabled",
        disabled: true,
        ...press,
      },
    ],
  },
];

export function IconButtonPage() {
  return (
    <Variants>
      {ICON_ROWS.map((row: r<IconRow>) => (
        <Variant key={row.name} name={row.name}>
          <Cluster>
            {row.buttons.map((button: r<IconButtonProps>) => (
              <IconButton key={button.accessibilityLabel} {...button} />
            ))}
          </Cluster>
        </Variant>
      ))}
    </Variants>
  );
}

const TERMS: LinkTextProps = { label: "Terms of Service", onPress: NOTHING };
const PRIVACY: LinkTextProps = { label: "Privacy Policy", onPress: NOTHING };

export function LinkTextPage() {
  return (
    <Variants>
      <Variant name="Inside prose: a span of the text, in its style">
        <Text textStyle="supporting" tone="secondary">
          By continuing you agree to our <LinkText {...TERMS} /> and{" "}
          <LinkText {...PRIVACY} />.
        </Text>
      </Variant>
      <Variant name="On its own: a whole touch target">
        <Cluster>
          <LinkText {...TERMS} />
          <LinkText {...PRIVACY} />
        </Cluster>
      </Variant>
      <Variant name="In a message: the colour of its words, underlined (tone text; an accent link would vanish on the user's own bubble)">
        <Text textStyle="body">
          Menu at{" "}
          <LinkText
            label="example.com/menu"
            tone="text"
            accessibilityLabel="Open example.com/menu"
            onPress={NOTHING}
          />{" "}
          or call{" "}
          <LinkText
            label="012-345 6789"
            tone="text"
            accessibilityLabel="Call 012-345 6789"
            onPress={NOTHING}
            onLongPress={NOTHING}
          />
        </Text>
      </Variant>
      <Variant name="With a hint for a screen reader">
        <LinkText
          label="Contact us"
          accessibilityHint="Opens a mail to the team"
          onPress={NOTHING}
        />
      </Variant>
    </Variants>
  );
}
