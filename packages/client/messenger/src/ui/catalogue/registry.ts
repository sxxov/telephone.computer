import { COMPONENT_PAGES } from "./components/registry";
import { CONTROL_PAGES } from "./controls/registry";
import {
  CHAT_PAGES,
  CONVERSATION_PAGES,
  GALLERY_PAGES,
  MEMORY_PAGES,
} from "./domain/registry";
import { FEEDBACK_PAGES } from "./feedback/registry";
import { FIELD_PAGES } from "./fields/registry";
import { FORM_PAGES } from "./form/registry";
import { IDENTITY_PAGES } from "./identity/registry";
import { LIST_PAGES } from "./lists/registry";
import { OVERLAY_PAGES } from "./overlays/registry";
import { PATTERN_PAGES } from "./patterns/registry";
import { PRIMITIVE_PAGES } from "./primitives/registry";
import { SCREEN_PAGES } from "./screens/registry";
import { SHELL_PAGES } from "./shell/registry";
import type { CatalogueFolder, CataloguePage } from "./types";

/**
 * Every kit folder's pages, in the order the index lists them: the UI
 * library's folders (ui-library.md §5.1) first, then today's components,
 * which they replace (UL-30 removes them). A card that adds a kit folder
 * adds its registry here and to the coverage test.
 */
export const CATALOGUE_FOLDERS: readonly CatalogueFolder[] = [
  { folder: "primitives", pages: PRIMITIVE_PAGES },
  { folder: "controls", pages: CONTROL_PAGES },
  { folder: "lists", pages: LIST_PAGES },
  { folder: "fields", pages: FIELD_PAGES },
  { folder: "overlays", pages: OVERLAY_PAGES },
  { folder: "identity", pages: IDENTITY_PAGES },
  { folder: "feedback", pages: FEEDBACK_PAGES },
  { folder: "screens", pages: SCREEN_PAGES },
  { folder: "patterns", pages: PATTERN_PAGES },
  { folder: "domain/chats", pages: CHAT_PAGES },
  { folder: "domain/conversation", pages: CONVERSATION_PAGES },
  { folder: "domain/memories", pages: MEMORY_PAGES },
  { folder: "domain/gallery", pages: GALLERY_PAGES },
  { folder: "components", pages: COMPONENT_PAGES },
  { folder: "form", pages: FORM_PAGES },
  { folder: "shell", pages: SHELL_PAGES },
];

const kebab = (name: string): string =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();

/**
 * The page a route segment names: its slug, or a component's own name
 * (`PrimaryButton` finds `primary-button`), which is how a script spells it.
 */
export function pageFor(component: string): CataloguePage | undefined {
  const slug = kebab(component);
  for (const { pages } of CATALOGUE_FOLDERS) {
    const found = pages.find(
      (page: r<CataloguePage>) => page.slug === component || page.slug === slug,
    );
    if (found !== undefined) return found;
  }
  return undefined;
}
