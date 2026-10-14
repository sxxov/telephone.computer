import {
  SEARCH_TOKENIZER,
  indexText,
  parseQuery,
} from "@server/common/tenant-db/search-text";
import { expect, test } from "bun:test";
import { readSearchTokenization } from "../../../support/search-tokenization";

test("index text matches the shared C105 vectors", async () => {
  const fixture = await readSearchTokenization();
  expect(fixture.tokenizer).toBe(SEARCH_TOKENIZER);
  expect(fixture.index.length).toBeGreaterThanOrEqual(10);
  for (const vector of fixture.index)
    expect({ name: vector.name, indexText: indexText(vector.text) }).toEqual({
      name: vector.name,
      indexText: vector.indexText,
    });
});

test("query plans match the shared C105 vectors", async () => {
  const fixture = await readSearchTokenization();
  expect(fixture.query.length).toBeGreaterThanOrEqual(10);
  for (const vector of fixture.query)
    expect({ name: vector.name, ...parseQuery(vector.query) }).toEqual({
      name: vector.name,
      match: vector.match,
      confirm: vector.confirm,
    });
});
