import { useWindowDimensions, View } from "react-native";
import { Reveal } from "../../feedback/Reveal";
import { Shimmer } from "../../feedback/Shimmer";
import { Skeleton } from "../../feedback/Skeleton";
import { Icon } from "../../primitives/Icon";
import { Text } from "../../primitives/Text";
import { CONVERSATION } from "../../theme/conversation";
import { grow } from "../../theme/glyph";
import { useTheme } from "../../theme/useTheme";
import { QuoteFrame } from "./BubbleParts";

export type RepliedQuoteProps = {
  /** Who replied: "Daniel"; null while their profile is being read (a placeholder line, never their source id, C146). */
  name: string | null;
  /** A line of their reply. */
  text: string;
};

/**
 * "Daniel already replied", with the reply as a one-line quote under it: the
 * real reply (an explicit reply link from the connector) that the inline
 * group and the reply sheet show before any suggestion. The header is the
 * state the row exists to tell, so it never loses its verb: when the line is
 * short of room the name is cut, never "already replied".
 */
export function RepliedQuote(props: r<RepliedQuoteProps>) {
  const theme = useTheme();
  // The first line is as tall as the text is drawn: the style's line height at the size now on the device, which stops growing at the style's cap (`grow`), so the mark is centred on the line the words are on, not on a taller box.
  const { fontScale } = useWindowDimensions();
  const { lineHeight, maxFontSizeMultiplier } = theme.textStyle.supporting.rn;
  const first = grow(theme, lineHeight, maxFontSizeMultiplier, fontScale);
  return (
    <View style={{ gap: theme.spacing[1] }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          gap: theme.spacing[2],
        }}
      >
        <View
          style={{
            minHeight: first,
            justifyContent: "center",
          }}
        >
          <Icon name="reply" size="supporting" tone="accent" />
        </View>
        <View style={{ flexShrink: 1 }}>
          {/* The whole label is one placeholder line until the name is read, then the label cross-fades in place: its words never reflow (V20). */}
          <Reveal
            ready={props.name !== null}
            skeleton={
              <Shimmer>
                <Skeleton.Line
                  textStyle="supporting"
                  width={CONVERSATION.bubble.repliedPending}
                />
              </Shimmer>
            }
          >
            <View style={{ flexDirection: "row" }}>
              <View style={{ flexShrink: 1 }}>
                <Text textStyle="supporting" strong lines={1}>
                  {props.name ?? ""}
                </Text>
              </View>
              <Text textStyle="supporting" strong lines={1}>
                {" already replied"}
              </Text>
            </View>
          </Reveal>
        </View>
      </View>
      <QuoteFrame>
        <Text textStyle="caption" lines={1}>
          {props.text}
        </Text>
      </QuoteFrame>
    </View>
  );
}
