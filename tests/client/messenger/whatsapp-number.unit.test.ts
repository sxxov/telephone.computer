import { expect, test } from "bun:test";
import "./ui.support";
import { formRows } from "./form-rows.support";
import {
  dialText,
  flagOf,
  searchCountries,
  type Country,
} from "../../../packages/client/messenger/src/features/connections/countries";
import { initialStage } from "../../../packages/client/messenger/src/features/connections/whatsapp-stages";
import {
  loadSource,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// The WhatsApp number in one joined field (C137, DR-03): the calling code with
// its flag before the number, a searchable list of countries behind the code,
// Malaysia first, and the digits the stage turns into an E.164 number.

const PhoneNumberField = await loadSource(
  "features/connections/components/PhoneNumberField.tsx",
  "PhoneNumberField",
);

/** Every country the field offers: an empty search is the whole list. */
const COUNTRIES = searchCountries("");
const country = (region: string) =>
  COUNTRIES.find((candidate: r<Country>) => candidate.region === region)!;
const MALAYSIA = country("MY");
const SINGAPORE = country("SG");

/** The field, mounted with recorders for what it reports. */
function field(national = "") {
  const picked: Country[] = [];
  const typed: string[] = [];
  const shown = mount(PhoneNumberField, {
    country: MALAYSIA,
    national,
    onCountry: (chosen: Country) => picked.push(chosen),
    onTyped: (text: string) => typed.push(text),
  });
  shown.flush();
  return { shown, picked, typed };
}

const call = (
  node: r<Node> | undefined,
  prop: string,
  ...args: readonly unknown[]
) => (node?.props[prop] as (...given: readonly unknown[]) => void)(...args);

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

test("on Android it is one outlined field labelled Phone number, whose leading content is the code, the flag and the arrow, and the code opens a searchable sheet", () => {
  useThemeKind("android");
  const { shown, picked, typed } = field();
  const [input] = nodes(shown.tree, "OutlinedTextField");
  expect(text(nodes(input, "OutlinedTextField.Label")[0])).toBe("Phone number");
  expect(input?.props.keyboardOptions).toMatchObject({ keyboardType: "phone" });
  expect(modifierOf(input!, "semantics").contentType).toBe("tel-national");
  // [+60 🇲🇾 ˅] [number]: the code first, then its flag.
  const code = nodes(
    nodes(input, "OutlinedTextField.LeadingIcon")[0],
    "Row",
  )[0]!;
  expect(nodes(code, "ComposeText").map(text)).toEqual(["+60", "🇲🇾"]);
  expect(modifierOf(code, "semantics").contentDescription).toBe(
    "Country code, Malaysia +60",
  );
  expect(nodes(shown.tree, "ModalBottomSheet")).toHaveLength(0);
  call(input, "onValueChange", "012-345 6789");
  expect(typed).toEqual(["012-345 6789"]);
  // Tapping the code opens Material's sheet: a search field over every country, the picked one checked.
  (modifierOf(code, "clickable").eventListener as () => void)();
  shown.flush();
  const [sheet] = nodes(shown.tree, "ModalBottomSheet");
  expect(sheet?.props.skipPartiallyExpanded).toBe(true);
  const search = nodes(sheet, "OutlinedTextField")[0]!;
  expect(text(nodes(search, "OutlinedTextField.Label")[0])).toBe(
    "Search countries",
  );
  const rows = () => formRows(nodes(shown.tree, "ModalBottomSheet")[0]);
  expect(rows()).toHaveLength(COUNTRIES.length);
  expect(rows()[0]?.label).toBe("Malaysia +60");
  call(search, "onValueChange", "sing");
  shown.flush();
  expect(rows().map((row) => row.label)).toEqual(["Singapore +65"]);
  rows()[0]?.press?.();
  shown.flush();
  expect(picked).toEqual([SINGAPORE]);
  expect(nodes(shown.tree, "ModalBottomSheet")).toHaveLength(0);
  // Swiping the sheet away closes it without a pick.
  (modifierOf(code, "clickable").eventListener as () => void)();
  shown.flush();
  call(nodes(shown.tree, "ModalBottomSheet")[0], "onDismissRequest");
  shown.flush();
  expect(nodes(shown.tree, "ModalBottomSheet")).toHaveLength(0);
  expect(picked).toEqual([SINGAPORE]);
});

test("on iOS it is one row of the form: the code's button, a divider and the number field, and the code opens the country list in a system sheet", () => {
  useThemeKind("ios");
  const { shown, picked, typed } = field();
  const [row] = nodes(shown.tree, "HStack");
  const code = formRows(row).find((each) => each.label.startsWith("Country"))!;
  expect(code.label).toBe("Country code, Malaysia +60");
  expect(nodes(code.node, "SwiftText").map(text)).toEqual(["+60", "🇲🇾"]);
  expect(nodes(row, "SwiftDivider")).toHaveLength(1);
  const input = nodes(row, "SwiftTextField").at(-1)!;
  expect(input.props.placeholder).toBe("12-345 6789");
  expect(modifierOf(input, "keyboardType").keyboardType).toBe("phone-pad");
  expect(modifierOf(input, "textContentType").textContentType).toBe(
    "telephoneNumber",
  );
  call(input, "onTextChange", "8123");
  expect(typed).toEqual(["8123"]);
  // The sheet holds nothing until it is opened.
  const sheet = () => nodes(shown.tree, "BottomSheet")[0]!;
  expect(sheet().props.isPresented).toBe(false);
  expect(nodes(sheet(), "Form")).toHaveLength(0);
  code.press?.();
  shown.flush();
  expect(sheet().props.isPresented).toBe(true);
  const list = () =>
    formRows(nodes(sheet(), "Form")[0]).filter(
      (each) => !each.label.startsWith("Country"),
    );
  expect(list()).toHaveLength(COUNTRIES.length);
  call(
    nodes(nodes(sheet(), "Form")[0], "SwiftTextField")[0],
    "onTextChange",
    "+65",
  );
  shown.flush();
  expect(list().map((each) => each.label)).toEqual(["Singapore +65"]);
  list()[0]?.press?.();
  shown.flush();
  expect(picked).toEqual([SINGAPORE]);
  expect(sheet().props.isPresented).toBe(false);
  // Once the sheet has slid away its list is gone.
  call(sheet(), "onDismiss");
  shown.flush();
  expect(nodes(sheet(), "Form")).toHaveLength(0);
});

test("the field shows the stage's digits: what was typed is not written back, and a whole number's national part replaces it", () => {
  useThemeKind("android");
  const { shown } = field("");
  const input = () => nodes(shown.tree, "OutlinedTextField")[0]!;
  call(input(), "onValueChange", "8123");
  shown.update({
    country: MALAYSIA,
    national: "8123",
    onCountry: () => undefined,
    onTyped: () => undefined,
  });
  shown.flush();
  const writes = () => (input().props.value as { writes: string[] }).writes;
  expect(writes()).toEqual([]);
  // Autofill gave "+65 8123 4567": the stage took the code off, so the field shows the rest.
  shown.update({
    country: SINGAPORE,
    national: "81234567",
    onCountry: () => undefined,
    onTyped: () => undefined,
  });
  shown.flush();
  expect(writes()).toEqual(["81234567"]);
  expect(modifiersOf(input()).some((each) => each.$type === "clickable")).toBe(
    false,
  );
});
