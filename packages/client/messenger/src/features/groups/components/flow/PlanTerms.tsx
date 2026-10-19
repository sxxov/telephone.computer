import { type LayoutChangeEvent, View } from "react-native";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import { LegalLinks, type LegalPage } from "./LegalLinks";

export type PlanTermsProps = {
  /** The renewal terms: the price and period, who pays through which store, that it renews, where to cancel. */
  note: string;
  legal: LegalPage | null;
  onLegal: (page: LegalPage) => void;
  /** The block's height once laid out, so the page leaves room for it above the button. */
  onHeight: (height: number) => void;
};

/**
 * Android: the purchase's terms right above Subscribe, in the bottom action
 * area (ui.md 1.10's terms line): the renewal terms in bodySmall and the Terms
 * of Service and Privacy Policy links under them, centred. They sit next to the
 * button that buys, legible at every text size, with nothing to scroll to
 * (the stores ask for both beside an auto-renewing subscription; no dark
 * pattern hides them).
 */
export function PlanTerms(props: r<PlanTermsProps>) {
  const theme = useTheme();
  return (
    <View
      onLayout={(event: r<LayoutChangeEvent>) =>
        props.onHeight(event.nativeEvent.layout.height)
      }
      style={{ paddingHorizontal: theme.space.sm }}
    >
      <Text role="caption" color="mutedForeground" center>
        {props.note}
      </Text>
      <LegalLinks dense legal={props.legal} onLegal={props.onLegal} />
    </View>
  );
}
