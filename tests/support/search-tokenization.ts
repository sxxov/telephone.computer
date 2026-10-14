import { type } from "arktype";
import { readFile } from "node:fs/promises";

const Tokenization = type({
  tokenizer: "string",
  index: type({
    name: "string",
    text: "string",
    indexText: "string",
    tokens: "string[]",
  }).array(),
  query: type({
    name: "string",
    query: "string",
    match: "string",
    confirm: "string[]",
  }).array(),
  search: type({
    name: "string",
    documents: "string[]",
    queries: type({ query: "string", matches: "number[]" }).array(),
  }).array(),
});

/**
 * The C105 vectors the device's Go message search
 * (connector-runtime/go/searchtext) also reads, so both sides tokenize alike.
 */
export async function readSearchTokenization() {
  return Tokenization.assert(
    JSON.parse(
      await readFile(
        new URL("../fixtures/search-tokenization.json", import.meta.url),
        "utf8",
      ),
    ),
  );
}
