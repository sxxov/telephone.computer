import { View } from "react-native";
import {
  LetterIndex,
  Stack,
  Surface,
  Text,
  type LetterIndexProps,
} from "../../index";
import { useTheme } from "../../theme/useTheme";
import { NOTHING, Note, Variant, Variants } from "../Demo";

const LETTERS: LetterIndexProps["letters"] = [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "#",
];

const PEOPLE: readonly string[] = [
  "Aisha Rahman",
  "Ben Tan",
  "Chen Wei",
  "Dewi Lim",
  "Elena Ruiz",
  "Farid Hassan",
];

/**
 * iOS's A-Z strip sits in the list's right margin, beside its rows. Android
 * has no such strip (§0 R-12): a long list there keeps its sticky letter
 * headers and takes Material's fast scroller, which the Selectable list page
 * draws (AD0-102).
 */
export function LetterIndexPage() {
  const theme = useTheme();
  if (theme.platform === "android")
    return (
      <Variants>
        <Note>
          Android has no A-Z index: a long list keeps its sticky letter headers
          and takes Material's fast scroller (see the Selectable list page).
        </Note>
      </Variants>
    );
  return (
    <Variants>
      <Variant name="In the list's right margin: touch or drag a letter">
        <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
          <View style={{ flex: 1 }}>
            <Surface level="inset" padding="item">
              <Stack gap="item">
                {PEOPLE.map((name: string) => (
                  <Text key={name} textStyle="rowTitle">
                    {name}
                  </Text>
                ))}
              </Stack>
            </Surface>
          </View>
          <LetterIndex letters={LETTERS} onChange={NOTHING} />
        </View>
      </Variant>
    </Variants>
  );
}
