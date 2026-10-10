import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { expect, test } from "bun:test";

import {
  encodeTerminalFields,
  TERMINAL_BINDING_DOMAIN,
  TERMINAL_LOOKUP_DOMAIN,
  TERMINAL_MEMBERS_DOMAIN,
  terminalBindingBytes,
  terminalLookupBytes,
  terminalMemberBytes,
  TerminalUploadBinding,
  type TerminalNativeMember,
} from "@telephone/contracts/terminal-binding";
import { LookupIngestTerminal } from "@telephone/contracts/observed-work";

interface GoldenVector {
  name: string;
  purpose?: "lookup" | "binding" | "members";
  domain: string;
  fields: string[];
  hex: string;
  sha256: string;
  input?: unknown;
}

interface GoldenFixture {
  vectors: GoldenVector[];
  framingCases: GoldenVector[];
  limits: {
    fields: number;
    fieldBytes: number;
    totalBytes: number;
    members: number;
  };
}

const fixture = JSON.parse(
  readFileSync(
    new URL("../fixtures/terminal-binding.json", import.meta.url),
    "utf8",
  ),
) as GoldenFixture;

function hex(bytes: r<Uint8Array>): string {
  return Array.from(bytes, (byte: r<number>) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function digest(bytes: r<Uint8Array>): string {
  return createHash("sha256").update(bytes).digest("hex");
}

test("terminal binding shared goldens fix typed fields, exact bytes, and SHA-256", () => {
  expect(fixture.vectors).toHaveLength(3);
  for (const vector of fixture.vectors) {
    const encoded = encodeTerminalFields(vector.domain, vector.fields);
    expect(hex(encoded), vector.name).toBe(vector.hex);
    expect(digest(encoded), vector.name).toBe(vector.sha256);
    switch (vector.purpose) {
      case "lookup":
        expect(
          hex(terminalLookupBytes(LookupIngestTerminal.assert(vector.input))),
          vector.name,
        ).toBe(vector.hex);
        break;
      case "binding":
        expect(
          hex(terminalBindingBytes(TerminalUploadBinding.assert(vector.input))),
          vector.name,
        ).toBe(vector.hex);
        break;
      case "members":
        expect(
          hex(terminalMemberBytes(vector.input as TerminalNativeMember[])),
          vector.name,
        ).toBe(vector.hex);
        break;
      case undefined:
      default:
        throw new Error(`Unknown golden purpose: ${vector.purpose}`);
    }
  }
});

test("framing goldens preserve UTF-8 bytes, boundaries, and field order", () => {
  for (const vector of fixture.framingCases) {
    const encoded = encodeTerminalFields(vector.domain, vector.fields);
    expect(hex(encoded), vector.name).toBe(vector.hex);
    expect(digest(encoded), vector.name).toBe(vector.sha256);
  }

  const left = fixture.framingCases.find(
    (vector: r<GoldenVector>) => vector.name === "boundary-collision-left",
  );
  const right = fixture.framingCases.find(
    (vector: r<GoldenVector>) => vector.name === "boundary-collision-right",
  );
  const ordered = fixture.framingCases.find(
    (vector: r<GoldenVector>) => vector.name === "ordered-fields",
  );
  const reordered = fixture.framingCases.find(
    (vector: r<GoldenVector>) => vector.name === "reordered-fields",
  );
  expect(left?.sha256).not.toBe(right?.sha256);
  expect(ordered?.sha256).not.toBe(reordered?.sha256);
  expect(TERMINAL_LOOKUP_DOMAIN).not.toBe(TERMINAL_BINDING_DOMAIN);
  expect(TERMINAL_BINDING_DOMAIN).not.toBe(TERMINAL_MEMBERS_DOMAIN);
});

test("generic framing enforces field, UTF-8, NUL, domain, and exact total limits", () => {
  const maxField = "界".repeat(1365) + "a";
  expect(new TextEncoder().encode(maxField).byteLength).toBe(
    fixture.limits.fieldBytes,
  );
  expect(
    encodeTerminalFields(TERMINAL_BINDING_DOMAIN, [maxField]),
  ).toBeInstanceOf(Uint8Array);
  expect(() =>
    encodeTerminalFields(TERMINAL_BINDING_DOMAIN, [`${maxField}a`]),
  ).toThrow();
  expect(
    encodeTerminalFields(
      TERMINAL_BINDING_DOMAIN,
      Array(fixture.limits.fields).fill(""),
    ),
  ).toBeInstanceOf(Uint8Array);
  expect(() =>
    encodeTerminalFields(
      TERMINAL_BINDING_DOMAIN,
      Array(fixture.limits.fields + 1).fill(""),
    ),
  ).toThrow();
  expect(() => encodeTerminalFields("telephone.unknown.lp1", ["x"])).toThrow();
  expect(() => encodeTerminalFields(TERMINAL_BINDING_DOMAIN, [])).toThrow();
  expect(() =>
    encodeTerminalFields(TERMINAL_BINDING_DOMAIN, ["has\0nul"]),
  ).toThrow();
  expect(() =>
    encodeTerminalFields(TERMINAL_BINDING_DOMAIN, ["\ud800"]),
  ).toThrow();

  const count = 64;
  const framingBytes =
    new TextEncoder().encode(TERMINAL_BINDING_DOMAIN).byteLength +
    1 +
    4 +
    count * 4;
  const payloadBytes = fixture.limits.totalBytes - framingBytes;
  const exactFields = [
    ...Array(63).fill("x".repeat(fixture.limits.fieldBytes)),
    "x".repeat(payloadBytes - 63 * fixture.limits.fieldBytes),
  ];
  const exact = encodeTerminalFields(TERMINAL_BINDING_DOMAIN, exactFields);
  expect(exact.byteLength).toBe(fixture.limits.totalBytes);
  expect(() =>
    encodeTerminalFields(TERMINAL_BINDING_DOMAIN, [
      ...exactFields.slice(0, -1),
      `${exactFields.at(-1)}x`,
    ]),
  ).toThrow();
});

test("terminal typed inputs reject invalid integer and cursor representations", () => {
  const lookup = fixture.vectors.find(
    (vector: r<GoldenVector>) => vector.purpose === "lookup",
  );
  const binding = fixture.vectors.find(
    (vector: r<GoldenVector>) => vector.purpose === "binding",
  );
  const members = fixture.vectors.find(
    (vector: r<GoldenVector>) => vector.purpose === "members",
  );
  expect(lookup).toBeDefined();
  expect(binding).toBeDefined();
  expect(members).toBeDefined();
  const lookupInput = LookupIngestTerminal.assert(lookup?.input);
  const bindingInput = TerminalUploadBinding.assert(binding?.input);
  const memberInput = members?.input as TerminalNativeMember[];

  expect(() =>
    terminalBindingBytes({
      ...bindingInput,
      scope: { ...bindingInput.scope, accessRevision: -1 },
    }),
  ).toThrow();
  expect(() =>
    terminalBindingBytes({
      ...bindingInput,
      scope: { ...bindingInput.scope, accessRevision: -0 },
    }),
  ).toThrow();
  expect(() =>
    terminalBindingBytes({
      ...bindingInput,
      scope: { ...bindingInput.scope, ruleRevision: 1.5 },
    }),
  ).toThrow();
  expect(() =>
    terminalBindingBytes({
      ...bindingInput,
      scope: {
        ...bindingInput.scope,
        assignmentEpoch: Number.MAX_SAFE_INTEGER + 1,
      },
    }),
  ).toThrow();
  expect(() =>
    terminalBindingBytes({ ...bindingInput, workerFence: 0 }),
  ).toThrow();
  expect(() =>
    terminalBindingBytes({ ...bindingInput, workerFence: 2.5 }),
  ).toThrow();
  expect(() =>
    terminalBindingBytes({
      ...bindingInput,
      workerFence: Number.MAX_SAFE_INTEGER + 1,
    }),
  ).toThrow();

  for (const windowId of ["0", "01", "-1", "9223372036854775808"])
    expect(() => terminalLookupBytes({ ...lookupInput, windowId })).toThrow();
  for (const cursor of ["01", "-1", "9223372036854775808"])
    expect(() =>
      terminalBindingBytes({
        ...bindingInput,
        declaration: { ...bindingInput.declaration, windowThrough: cursor },
      }),
    ).toThrow();
  expect(() =>
    terminalMemberBytes([{ ...memberInput[0]!, sequence: "01" }]),
  ).toThrow();
  expect(() =>
    terminalMemberBytes([
      { ...memberInput[0]!, sequence: "9223372036854775808" },
    ]),
  ).toThrow();
});

test("member bindings preserve absent, empty, and zero-valued optionals", () => {
  const vector = fixture.vectors.find(
    (entry: r<GoldenVector>) => entry.purpose === "members",
  );
  const members = vector?.input as TerminalNativeMember[];
  expect("realmId" in members[0]!.source.chat).toBe(false);
  expect("partId" in members[0]!.source).toBe(false);
  expect("revisionId" in members[0]!.source).toBe(false);
  expect(members[1]!.source.partId).toBe("");
  expect(members[1]!.source.revisionId).toBe("0");

  const absent = terminalMemberBytes(members);
  const presentZero = terminalMemberBytes([
    { ...members[0]!, source: { ...members[0]!.source, partId: "0" } },
    members[1]!,
  ]);
  const presentEmpty = terminalMemberBytes([
    { ...members[0]!, source: { ...members[0]!.source, partId: "" } },
    members[1]!,
  ]);
  expect(hex(absent)).not.toBe(hex(presentZero));
  expect(hex(absent)).not.toBe(hex(presentEmpty));
  expect(hex(presentZero)).not.toBe(hex(presentEmpty));
  expect(
    hex(
      terminalMemberBytes([
        members[0]!,
        {
          ...members[1]!,
          source: {
            chat: members[1]!.source.chat,
            messageId: members[1]!.source.messageId,
            partId: "",
          },
        },
      ]),
    ),
  ).not.toBe(hex(absent));
  expect(() => terminalMemberBytes([...members].reverse())).toThrow();
  expect(() =>
    terminalMemberBytes([
      members[0]!,
      { ...members[1]!, eventId: members[0]!.eventId },
    ]),
  ).toThrow();

  const realmAbsent = terminalMemberBytes([members[0]!]);
  const realmPresent = terminalMemberBytes([
    {
      ...members[0]!,
      source: {
        ...members[0]!.source,
        chat: { ...members[0]!.source.chat, realmId: "realm" },
      },
    },
  ]);
  expect(hex(realmPresent)).not.toBe(hex(realmAbsent));
});
