import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  ConfirmHostPage,
  FormCustomPage,
  FormPlainPage,
  FormScreenPage,
  FormSectionPage,
} from "./containers";
import { FormFieldPage, FormProgressPage, FormTextFieldPage } from "./fields";
import {
  FormChoiceRowPage,
  FormNavRowPage,
  FormRowPage,
  FormTogglePage,
} from "./rows";

/** The pages of `src/ui/form`: each is a native form of its own, since a row draws only inside one. */
export const FORM_PAGES: readonly CataloguePage[] = [
  entry("form-screen", "Form screen", ["FormScreen"], FormScreenPage, "form"),
  entry(
    "form-section",
    "Form section",
    ["FormSection"],
    FormSectionPage,
    "form",
  ),
  entry(
    "form-row",
    "Form row",
    ["FormRow", "AndroidRow", "IosRow"],
    FormRowPage,
    "form",
  ),
  entry("form-nav-row", "Form nav row", ["FormNavRow"], FormNavRowPage, "form"),
  entry(
    "form-choice-row",
    "Form choice row",
    ["FormChoiceRow"],
    FormChoiceRowPage,
    "form",
  ),
  entry("form-toggle", "Form toggle", ["FormToggle"], FormTogglePage, "form"),
  entry("form-field", "Form field", ["FormField"], FormFieldPage, "form"),
  entry(
    "form-text-field",
    "Form text field",
    ["FormTextField"],
    FormTextFieldPage,
    "form",
  ),
  entry(
    "form-progress",
    "Form progress",
    ["FormProgress"],
    FormProgressPage,
    "form",
  ),
  entry("form-plain", "Form plain", ["FormPlain"], FormPlainPage, "form"),
  entry("form-custom", "Form custom", ["FormCustom"], FormCustomPage, "form"),
  entry(
    "confirm-host",
    "Confirm host",
    ["ConfirmHost"],
    ConfirmHostPage,
    "form",
  ),
];
