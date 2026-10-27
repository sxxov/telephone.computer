import { LinkText, Stack, Text } from "../../../../ui";

export type LegalPage = "terms" | "privacy";

export type LegalLinksProps = {
  /** The page just asked for, whose words are not published yet; null when none. */
  legal: LegalPage | null;
  onLegal: (page: LegalPage) => void;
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
 * The Terms of Service and Privacy Policy as links at the foot of a plan page (the stores ask for both beside an
 * auto-renewing subscription), not buttons (C137, DC-36), on the page's left edge like every other block of a plan
 * page (AD1-6). Until the pages are published, a link says so under them.
 */
export function LegalLinks(props: r<LegalLinksProps>) {
  return (
    <Stack gap="item">
      <Stack direction="horizontal" gap="item" wrap>
        {LINKS.map((link: r<(typeof LINKS)[number]>) => (
          <LinkText
            key={link.page}
            label={link.label}
            onPress={() => props.onLegal(link.page)}
          />
        ))}
      </Stack>
      {props.legal === null ? null : (
        <Text textStyle="caption" tone="secondary">
          {NOT_YET[props.legal]}
        </Text>
      )}
    </Stack>
  );
}

/**
 * Enterprise under the store plans (C134: by contact, set up by an operator): what it offers and a "Contact us"
 * link that writes to the team, a link rather than a plan with an icon (C137, DC-36).
 */
export function EnterpriseLink(props: r<{ onContact: () => void }>) {
  return (
    <Stack gap="item" align="start">
      <Text textStyle="supporting" tone="secondary">
        Enterprise: more seats, custom limits and an invoice, set up for you.
      </Text>
      <LinkText
        label="Contact us"
        accessibilityHint="Writes to the team about Enterprise"
        onPress={props.onContact}
      />
    </Stack>
  );
}
