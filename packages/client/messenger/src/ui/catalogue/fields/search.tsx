import { useState } from "react";
import {
  Button,
  SearchField,
  Text,
  useSearchHandle,
  type SearchFieldProps,
} from "../../index";
import { Note, Variant, Variants } from "../Demo";

type Placement = SearchFieldProps["placement"];

/** One field with its own query, which says on the page what it last heard. */
function Field(
  props: r<{ placement: Placement; initial: string; placeholder: string }>,
) {
  const [query, setQuery] = useState(props.initial);
  const [heard, setHeard] = useState("At rest");
  return (
    <>
      <SearchField
        value={query}
        onChange={setQuery}
        placeholder={props.placeholder}
        placement={props.placement}
        onActiveChange={(active: boolean) =>
          setHeard(
            active ? "Active: results replace the title and pills" : "At rest",
          )
        }
        onSubmit={() => setHeard(`Searched for “${query}”`)}
        onCancel={() => setHeard("Cancelled: the query is empty")}
      />
      <Text textStyle="caption" tone="secondary">
        {heard}
      </Text>
      <Text textStyle="caption" tone="secondary">
        {`The app holds “${query}”`}
      </Text>
    </>
  );
}

/** A field the screen starts from outside, as a link that opens search does: the button asks its handle for the cursor. */
function HandledField() {
  const [query, setQuery] = useState("");
  const handle = useSearchHandle();
  return (
    <>
      <SearchField
        value={query}
        onChange={setQuery}
        placeholder="Search messages and memories"
        placement="inPicker"
        handle={handle}
      />
      <Button
        label="Ask for the cursor"
        emphasis="secondary"
        size="small"
        onPress={handle.focus}
      />
    </>
  );
}

export function SearchFieldPage() {
  return (
    <Variants>
      <Variant name="Under a large title (header)">
        <Note>
          iOS: the bar's own search, under this page's title. Android: the 48 dp
          field, which the screen template puts under the title.
        </Note>
        <Field
          placement="header"
          initial=""
          placeholder="Search messages and memories"
        />
      </Variant>
      <Variant name="Above a picker's list, typed">
        <Field
          placement="inPicker"
          initial="Aisha"
          placeholder="Search chats"
        />
      </Variant>
      <Variant name="In a sheet, empty">
        <Field placement="inSheet" initial="" placeholder="Search countries" />
      </Variant>
      <Variant name="Started from outside by its handle (the keyboard comes up)">
        <HandledField />
      </Variant>
      <Note>
        Tap a field to start search: Cancel (iOS) or the back arrow in the field
        (Android, and Back) ends it and empties the query.
      </Note>
      <Note>
        Type quickly: every letter stays in the field and reaches the app, whose
        query is shown under each field.
      </Note>
    </Variants>
  );
}
