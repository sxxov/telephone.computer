import { useState } from "react";
import { Catalogue } from "./Catalogue";

/** The catalogue with its demo state: which tab and switch are on. */
export function CatalogueScreen() {
  const [tab, setTab] = useState("all");
  const [toggled, setToggled] = useState(false);
  return (
    <Catalogue
      tab={tab}
      onTab={setTab}
      toggled={toggled}
      onToggle={setToggled}
    />
  );
}
