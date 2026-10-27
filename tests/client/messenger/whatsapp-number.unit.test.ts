import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import "./ui.support";
import {
  dialText,
  flagOf,
  searchCountries,
  type Country,
} from "../../../packages/client/messenger/src/features/connections/countries";
import { initialStage } from "../../../packages/client/messenger/src/features/connections/whatsapp-stages";
import { draw, loadSource, nodes, useThemeKind } from "./ui.support";

// The WhatsApp number (C137, DR-03): the country with its flag, from the
// kit's searchable country picker, Malaysia first, and the number after its
// calling code, which the stage turns into an E.164 number. The field itself
// is the kit's PhoneNumberField (ui-kit-fields, ui-kit-picker).

const WhatsAppNumberStage = await loadSource(
  "features/connections/components/WhatsAppNumberStage.tsx",
  "WhatsAppNumberStage",
);
/** A pick the country row asked for, as the kit's picker host would draw it. */
type Pick = {
  choices: readonly { key: string; title: string; value?: string }[];
  selected?: string;
  settle: (key: string | null) => void;
};
const { pickerSlot } = (await import(
  fileURLToPath(
    new URL(
      "../../../packages/client/messenger/src/ui/patterns/pickers.ts",
      import.meta.url,
    ),
  )
)) as {
  pickerSlot: {
    subscribe: (listener: (request: r<Pick> | null) => void) => () => void;
  };
};

/** Every country the field offers: an empty search is the whole list. */
const COUNTRIES = searchCountries("");
const country = (region: string) =>
  COUNTRIES.find((candidate: r<Country>) => candidate.region === region)!;
const MALAYSIA = country("MY");
const SINGAPORE = country("SG");

test("a country's flag is spelt from its region, its code has a plus, and Malaysia is where a number starts", () => {
  expect(flagOf(MALAYSIA)).toBe("🇲🇾");
  expect(flagOf(SINGAPORE)).toBe("🇸🇬");
  expect(dialText(MALAYSIA)).toBe("+60");
  expect(initialStage.country).toEqual(MALAYSIA);
  expect(COUNTRIES[0]).toEqual(MALAYSIA);
});

test("the country list is searched by a word of the name, the region or the calling code, in the list's order", () => {
  expect(COUNTRIES).toHaveLength(27);
  expect(searchCountries("  ")).toBe(COUNTRIES);
  expect(searchCountries("ma").map((each) => each.region)).toEqual(["MY"]);
  expect(searchCountries("Kingdom").map((each) => each.region)).toEqual(["GB"]);
  expect(searchCountries("united").map((each) => each.region)).toEqual([
    "AE",
    "GB",
    "US",
  ]);
  expect(searchCountries("united k").map((each) => each.region)).toEqual([
    "GB",
  ]);
  expect(searchCountries("sg").map((each) => each.region)).toEqual(["SG"]);
  expect(searchCountries("+65").map((each) => each.region)).toEqual(["SG"]);
  // Canada and the United States share +1; both are found.
  expect(searchCountries("1").map((each) => each.region)).toEqual(["CA", "US"]);
  expect(searchCountries("+6").every((each) => each.dial.startsWith("6"))).toBe(
    true,
  );
  expect(searchCountries("zz")).toEqual([]);
});

/** Presses the joined field's country (AD0-42): iOS's button in the field's row, Android's text button in its leading slot. */
function pressCountry(tree: unknown, kind: "ios" | "android"): void {
  if (kind === "ios") {
    const [row] = nodes(tree, "LabeledContent");
    (nodes(row, "SwiftButton")[0]?.props.onPress as () => void)();
    return;
  }
  const [slot] = nodes(tree, "TextField.LeadingIcon");
  (nodes(slot, "TextButton")[0]?.props.onClick as () => void)();
}

test("the field's country asks the kit's picker for a country, flags and codes included, Malaysia picked; the one chosen goes to the stage", async () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const dispatched: unknown[] = [];
    const tree = draw(WhatsAppNumberStage, {
      state: { ...initialStage },
      dispatch: (action: unknown) => dispatched.push(action),
      valid: false,
      onContinue: () => undefined,
    });
    const asked: r<Pick>[] = [];
    const stop = pickerSlot.subscribe((request) => {
      if (request !== null) asked.push(request);
    });
    pressCountry(tree, kind);
    expect(asked).toHaveLength(1);
    const [pick] = asked;
    expect(pick?.selected).toBe("MY");
    expect(pick?.choices).toHaveLength(COUNTRIES.length);
    expect(pick?.choices[0]).toEqual({
      key: "MY",
      title: "🇲🇾 Malaysia",
      value: "+60",
    });
    pick?.settle("SG");
    await Bun.sleep(0);
    expect(dispatched).toEqual([{ type: "country", country: SINGAPORE }]);
    stop();
  }
});
