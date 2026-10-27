import { useState } from "react";
import { IconButton, SearchScopes } from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";

/** Search's scopes, as the search screens have them. */
const SCOPES = [
  { key: "all", label: "All" },
  { key: "messages", label: "Messages" },
  { key: "memories", label: "Memories" },
] as const;

/** The scopes over search's results, with Sort at the end, and alone; a tap chooses a scope. */
export function SearchScopesPage() {
  const [scope, setScope] = useState<string>("all");
  const scopes = {
    items: SCOPES,
    selected: scope,
    onChange: setScope,
    accessibilityLabel: "Search scope",
  };
  return (
    <Variants>
      <Variant name="Over the results, with Sort">
        <SearchScopes
          scopes={scopes}
          trailing={
            <IconButton
              icon="sort"
              accessibilityLabel="Sort results"
              menu={{
                items: [
                  { key: "relevance", label: "Relevance", selected: true },
                  { key: "newest", label: "Newest first" },
                  { key: "oldest", label: "Oldest first" },
                ],
                selection: "single",
                onSelect: NOTHING,
              }}
            />
          }
        />
      </Variant>
      <Variant name="Alone">
        <SearchScopes scopes={scopes} />
      </Variant>
    </Variants>
  );
}
