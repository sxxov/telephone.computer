import { COMPONENT_PAGES } from "./components/registry";
import { FORM_PAGES } from "./form/registry";
import { SHELL_PAGES } from "./shell/registry";
import type { CatalogueFolder, CataloguePage } from "./types";

/**
 * Every kit folder's pages, in the order the index lists them. A card that
 * adds a kit folder adds its registry here and to the coverage test.
 */
export const CATALOGUE_FOLDERS: readonly CatalogueFolder[] = [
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
