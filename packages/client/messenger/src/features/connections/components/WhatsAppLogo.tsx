import { View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { HIDDEN } from "../../../ui/components/a11y";
import { networkFill } from "../../../ui/theme/theme";
import { useTheme } from "../../../ui/theme/useTheme";

/** The speech bubble and handset, in a 24 by 24 box. */
const GLYPH =
  "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.3-.15-1.263-.465-2.403-1.485-.888-.795-1.484-1.77-1.66-2.07-.174-.3-.019-.465.13-.615.136-.135.301-.345.451-.523.146-.181.194-.301.297-.496.1-.21.049-.375-.025-.524-.075-.15-.672-1.62-.922-2.206-.24-.584-.487-.51-.672-.51-.172-.015-.371-.015-.571-.015-.2 0-.523.074-.797.359-.273.3-1.045 1.02-1.045 2.475s1.07 2.865 1.219 3.075c.149.18 2.095 3.195 5.076 4.485.714.3 1.27.48 1.704.629.714.227 1.365.195 1.88.121.574-.091 1.767-.721 2.016-1.426.255-.705.255-1.29.18-1.425-.074-.135-.27-.21-.57-.345m-5.446 7.443h-.016c-1.77 0-3.524-.48-5.055-1.38l-.36-.214-3.75.975 1.005-3.645-.239-.375c-.99-1.576-1.516-3.391-1.516-5.26 0-5.445 4.455-9.885 9.942-9.885 2.654 0 5.145 1.035 7.021 2.91 1.875 1.859 2.909 4.35 2.909 6.99-.004 5.444-4.46 9.885-9.935 9.885M20.52 3.449C18.24 1.245 15.24 0 12.045 0 5.463 0 .104 5.334.101 11.893c0 2.096.549 4.14 1.595 5.945L0 24l6.335-1.652c1.746.943 3.71 1.444 5.71 1.447h.006c6.585 0 11.946-5.336 11.949-11.896 0-3.176-1.24-6.165-3.495-8.411";

/**
 * The WhatsApp logo in a circle (DR-04, C137: a linked app shows its real logo).
 * The glyph is 60% of the circle and centred in it. Feature-local until the kit's
 * brand logos land (DR-01, `src/ui`), which this should then give way to. Decoration.
 * The fills are the WhatsApp network token and the fixed foreground (tokens.ts), so
 * no colour is written here; WhatsApp's brighter brand green waits for a token (DR-08).
 */
export function WhatsAppLogo(props: r<{ size: number }>) {
  const theme = useTheme();
  return (
    <View {...HIDDEN} style={{ width: props.size, height: props.size }}>
      <Svg width={props.size} height={props.size} viewBox="-8 -8 40 40">
        <Circle cx={12} cy={12} r={20} fill={networkFill(theme, "whatsapp")} />
        <Path d={GLYPH} fill={theme.tokens.fixedForeground} />
      </Svg>
    </View>
  );
}
