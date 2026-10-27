import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  AddressFieldPage,
  FieldClearPage,
  MessageInputPage,
  PhoneNumberFieldPage,
  TextFieldPage,
} from "./pages";
import { SearchFieldPage } from "./search";

/** The pages of `src/ui/fields`: every component and state, each drawn through its facade on both platforms. */
export const FIELD_PAGES: readonly CataloguePage[] = [
  entry(
    "text-field",
    "Text field",
    ["TextField", "TextFieldIos", "TextFieldAndroid"],
    TextFieldPage,
    "form",
  ),
  entry("message-input", "Message input", ["MessageInput"], MessageInputPage),
  entry("field-clear", "Field clear", ["FieldClear"], FieldClearPage),
  entry(
    "search-field",
    "Search field",
    ["SearchField", "SearchHeaderIos", "SearchFieldIos", "SearchFieldAndroid"],
    SearchFieldPage,
  ),
  entry(
    "phone-number-field",
    "Phone number field",
    ["PhoneNumberField"],
    PhoneNumberFieldPage,
    "form",
  ),
  entry(
    "address-field",
    "Address field",
    ["AddressField", "AddressEntryRow"],
    AddressFieldPage,
    "form",
  ),
];
