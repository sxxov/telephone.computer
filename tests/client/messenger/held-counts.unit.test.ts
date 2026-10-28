import { expect, test } from "bun:test";
import "./ui.support";
import { withHeldCounts } from "../../../packages/client/messenger/src/features/chats/tabs";

// The pill counts of the last run draw until the chat list is read (C146): a pill is whole from the first frame.

const tabs = [
  { key: "all", label: "All" },
  { key: "group:g1", label: "Falcon team", count: 2 },
  { key: "group:g2", label: "Mum" },
];
const held = (key: string): number | null =>
  ({ all: 15, "group:g1": 4 })[key] ?? null;

test("until the chat list is read each pill shows the count it last had; a pill with none held shows none", () => {
  expect(withHeldCounts(tabs, held, false)).toEqual([
    { key: "all", label: "All", count: 15 },
    { key: "group:g1", label: "Falcon team", count: 4 },
    { key: "group:g2", label: "Mum" },
  ]);
});

test("once the list is read the tabs are the fresh ones, untouched", () => {
  expect(withHeldCounts(tabs, held, true)).toBe(tabs);
});

test("with no count kept All's is the kit's pending slot (a first launch), and a Space with none shows none", () => {
  expect(withHeldCounts(tabs, () => null, false)).toEqual([
    { key: "all", label: "All", count: "pending" },
    { key: "group:g1", label: "Falcon team", count: 2 },
    { key: "group:g2", label: "Mum" },
  ]);
});
