import { View } from "react-native";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { IconTile } from "../../../ui/components/IconTile";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";

type Card = { sender: string; time: string; body: string; reply?: boolean };

/** What notifications will look like: made-up senders and messages. */
const CARDS: readonly Card[] = [
  { sender: "Mum", time: "now", body: "Jom makan tonight? Dad's buying satay" },
  {
    sender: "Priya Nair",
    time: "2m ago",
    body: "That café was so good, sending pics",
  },
  {
    sender: "Needs a reply",
    time: "9:12",
    body: "Wei Jie asked about Ah Ma's clinic. 3 suggested replies are ready.",
    reply: true,
  },
];

/** Three example notifications on glass, the last the one the app is for. Decoration. */
export function NotificationCards() {
  const theme = useTheme();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ gap: theme.space.sm }}
    >
      {CARDS.map((card: r<Card>) => (
        <GlassSurface key={card.sender} radius={theme.radius.inlineCard}>
          <View
            style={{
              flexDirection: "row",
              gap: theme.space.md,
              padding: theme.space.md,
            }}
          >
            <IconTile
              round
              icon={card.reply === true ? "memory" : "bell"}
              size={40}
            />
            <View style={{ flex: 1 }}>
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  gap: theme.space.sm,
                }}
              >
                <Text role="callout" strong numberOfLines={1}>
                  {card.sender}
                </Text>
                <Text role="caption" color="labelSecondary">
                  {card.time}
                </Text>
              </View>
              <Text role="callout" color="labelSecondary" numberOfLines={2}>
                {card.body}
              </Text>
            </View>
          </View>
        </GlassSurface>
      ))}
    </View>
  );
}
