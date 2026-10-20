import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  AddressFieldPage,
  MessageInputPage,
  PhoneNumberFieldPage,
  SearchFieldPage,
  TextFieldPage,
} from "./pages";

/** The pages of `src/ui/fields` (UL-08's stub facades; UL-13 fills them). */
export const FIELD_PAGES: readonly CataloguePage[] = [
  entry("text-field", "Text field", ["TextField"], TextFieldPage),
  entry("message-input", "Message input", ["MessageInput"], MessageInputPage),
  entry("search-field", "Search field", ["SearchField"], SearchFieldPage),
  entry(
    "phone-number-field",
    "Phone number field",
    ["PhoneNumberField"],
    PhoneNumberFieldPage,
  ),
  entry("address-field", "Address field", ["AddressField"], AddressFieldPage),
];
