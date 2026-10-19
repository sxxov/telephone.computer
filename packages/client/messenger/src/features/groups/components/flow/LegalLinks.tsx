import { Pressable, View } from "react-native";
import { pressFeedback } from "../../../../ui/components/press";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";

export type LegalPage = "terms" | "privacy";

export type LegalLinksProps = {
  /** The page just asked for, whose words are not published yet; null when none. */
  legal: LegalPage | null;
  onLegal: (page: LegalPage) => void;
  /** Smaller words, for the terms line above a purchase button (Android's bodySmall, emphasized). */
  dense?: boolean;
};

const LINKS: readonly { page: LegalPage; label: string }[] = [
  { page: "terms", label: "Terms of Service" },
  { page: "privacy", label: "Privacy Policy" },
];

const NOT_YET: Readonly<Record<LegalPage, string>> = {
  terms: "The Terms of Service will be available at launch.",
  privacy: "The Privacy Policy will be available at launch.",
};

/**
 * The Terms of Service and Privacy Policy as links under the plans (the stores ask for both beside an
 * auto-renewing subscription), not buttons (C137). Until the pages are published, a link says so under them.
 */
export function LegalLinks(props: r<LegalLinksProps>) {
  const theme = useTheme();
  return (
    <View
      style={{
        alignItems: "center",
        gap: props.dense === true ? 0 : theme.space.xs,
      }}
    >
      <View style={{ flexDirection: "row", gap: theme.space.lg }}>
        {LINKS.map((link: r<(typeof LINKS)[number]>) => (
          <Pressable
            key={link.page}
            accessibilityRole="link"
            onPress={() => props.onLegal(link.page)}
            {...pressFeedback(theme, {
              minHeight: theme.size.hit,
              justifyContent: "center",
            })}
          >
            <Text role={props.dense === true ? "caption" : "callout"} strong>
              {link.label}
            </Text>
          </Pressable>
        ))}
      </View>
      {props.legal !== null && (
        <Text role="caption" color="mutedForeground" center>
          {NOT_YET[props.legal]}
        </Text>
      )}
    </View>
  );
}

/**
 * Enterprise under the store plans (C134: by contact, set up by an operator): what it offers and a "Contact us"
 * link that opens a mail to the team, a link rather than a plan row with an icon (C137).
 */
export function EnterpriseLink(props: r<{ onContact: () => void }>) {
  const theme = useTheme();
  return (
    <View style={{ alignItems: "center", gap: theme.space.xs }}>
      <Text role="callout" color="mutedForeground" center>
        Enterprise: more seats, custom limits and an invoice, set up for you.
      </Text>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Contact us about Enterprise"
        onPress={props.onContact}
        {...pressFeedback(theme, {
          minHeight: theme.size.hit,
          justifyContent: "center",
        })}
      >
        <Text role="callout" strong>
          Contact us
        </Text>
      </Pressable>
    </View>
  );
}
