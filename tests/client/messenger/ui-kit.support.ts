import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  accessibilityLabelOf,
  draw,
  env,
  everyNode,
  modifierOf,
  modifiersOf,
  nodes,
  text,
  useThemeKind,
  type Component,
  type Modifier,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { warmRoles } from "./ui-glyph.support";

// The kit's contract tests (ui-library.md §9.4), one file per kit folder: the
// folder exports exactly the components RFC §7 names for it, each owns a job
// in `jobs.ts`, and each renders through its facade on both platforms.

const kitPath = (path: string) =>
  fileURLToPath(
    new URL(
      `../../../packages/client/messenger/src/ui/${path}`,
      import.meta.url,
    ),
  );

/** A kit module's exports, loaded by path. */
export async function kitModule(
  path: string,
): Promise<Record<string, unknown>> {
  return (await import(kitPath(path))) as Record<string, unknown>;
}

/** The functions a module exports (components and hooks), sorted. */
export function functionsOf(module: r<Record<string, unknown>>): string[] {
  return Object.keys(module)
    .filter((name: string) => typeof module[name] === "function")
    .sort();
}

type Jobs = Record<string, readonly { job: string; owner: string }[]>;

/** `jobs.ts`'s table: job owners by kit folder. */
export const JOBS = (await kitModule("jobs.ts")).JOBS as Jobs;

/** Every string a rendered tree shows or names: its text, its nodes' labels and titles, and what a screen reader calls its controls. */
export function words(tree: unknown): string {
  const named = everyNode(tree).flatMap((node: r<Node>) => [
    ...["label", "title", "placeholder", "message", "description"]
      .map((prop: string) => node.props[prop])
      .filter((value: unknown): value is string => typeof value === "string"),
    accessibilityLabelOf(node) ?? "",
    // The titles of a native control that takes its words as a list (the segmented control, UL-38; Android's connected button group, UL-43).
    ...(Array.isArray(node.props.segments)
      ? (
          node.props.segments as readonly { title?: string; label?: string }[]
        ).map((segment) => segment.title ?? segment.label ?? "")
      : []),
    // What TalkBack says for a Compose control that names itself (a switch).
    ...modifiersOf(node)
      .filter((modifier) => modifier.$type === "semantics")
      .map((modifier) => String(modifier.contentDescription ?? "")),
  ]);
  const pressed = nodes(tree, "Pressable").map(
    (node: r<Node>) => accessibilityLabelOf(node) ?? "",
  );
  return [text(tree), ...named, ...pressed].join(" | ");
}

const PLATFORMS: readonly ThemeKind[] = ["ios", "android"];

/** One facade's sample: its props, and a word it must show on both platforms. */
export type Sample = {
  props: Record<string, unknown>;
  shows?: string;
  /** A hook (`useBarActions`): rendered from a component that calls it. */
  hook?: boolean;
  /** A host at rest draws nothing until it is asked to show something. */
  quiet?: boolean;
  /** Material Symbols an Android control draws to images before it shows (at every icon role's size). */
  symbols?: readonly string[];
};

const asComponent = (exported: unknown, hook: boolean): Component => {
  const run = exported as Component;
  return hook ? (props: r<Record<string, unknown>>) => run(props) : run;
};

/**
 * The contract of a kit folder: it exports the RFC's components and hooks
 * (`rfc`, a constant in each test file) and nothing else that is a function,
 * `jobs.ts` names each as a job's owner, and each one draws on iOS and on
 * Android from its sample. `parts` names the folder's namespaces of parts
 * (the illustration parts, `Art`): each is an object of components that owns
 * one job, and its test file checks what it draws.
 */
export function folderContract(
  folder: string,
  rfc: readonly string[],
  samples: r<Record<string, Sample>>,
  parts: readonly string[] = [],
): void {
  test(`${folder}: the folder exports the components RFC §7 names for it, and jobs.ts names each as an owner`, async () => {
    const module = await kitModule(`${folder}/index.ts`);
    expect(functionsOf(module)).toEqual([...rfc].sort());
    for (const part of parts) expect(typeof module[part]).toBe("object");
    expect((JOBS[folder] ?? []).map((job) => job.owner).sort()).toEqual(
      [...rfc, ...parts].sort(),
    );
    expect(Object.keys(samples).sort()).toEqual([...rfc].sort());
  });
  for (const name of rfc)
    test(`${folder}: ${name} draws through its facade on iOS and on Android`, async () => {
      const module = await kitModule(`${folder}/index.ts`);
      const sample = samples[name];
      if (sample === undefined) throw new Error(`No sample for ${name}`);
      const component = asComponent(module[name], sample.hook === true);
      for (const kind of PLATFORMS) {
        useThemeKind(kind);
        env.system.os = kind === "android" ? "android" : "ios";
        if (kind === "android" && sample.symbols !== undefined)
          await warmRoles(sample.symbols, env.theme.color.text.primary);
        const tree = draw(component, sample.props);
        env.system.os = "ios";
        if (sample.quiet !== true)
          expect({ name, kind, drawn: everyNode(tree).length > 0 }).toEqual({
            name,
            kind,
            drawn: true,
          });
        if (sample.shows !== undefined)
          expect({ name, kind, words: words(tree) }).toMatchObject({
            name,
            kind,
            words: expect.stringContaining(sample.shows) as unknown,
          });
      }
    });
}

/** What a press or a change does in a sample: nothing. */
export const noop = () => undefined;

/**
 * The emphasis an iOS kit control draws, read from its glass (C147): "prominent"
 * for glass tinted with the accent or the destructive red, "quiet" for any other
 * glass (plain, or a disabled control's), else the button's own style
 * ("borderless", "plain"). The kit draws each control's glass itself, so a test
 * reads the emphasis from what is drawn.
 */
export function iosStyleOf(button: unknown): string {
  const node = button as Node;
  const glass = everyNode(node)
    .flatMap((candidate: r<Node>) => modifiersOf(candidate))
    .find((m: r<Modifier>) => m.$type === "glassEffect");
  if (glass === undefined) return String(modifierOf(node, "buttonStyle").style);
  const { accent, status } = env.theme.color;
  const { tint } = (glass.glass ?? {}) as { tint?: unknown };
  // A prominent control is the accent's or the destructive red's tinted glass (the system red on iOS, AD0-4).
  return tint === accent.fill || tint === status.destructiveFill
    ? "prominent"
    : "quiet";
}

/** The glass a control draws on iOS (C147): the first `glassEffect` among the modifiers of the node and its children. */
export type DrawnGlass = {
  glass: { variant: string; interactive?: boolean; tint?: unknown };
  shape: string;
  cornerRadius?: number;
};
export function glassOf(tree: unknown): DrawnGlass | undefined {
  const found = everyNode(tree as Node)
    .flatMap((candidate: r<Node>) => modifiersOf(candidate))
    .find((m: r<Modifier>) => m.$type === "glassEffect");
  return found === undefined ? undefined : (found as unknown as DrawnGlass);
}

/** Whether a control draws a flat fill of its own on iOS: none does (C147), its material is glass. */
export function drawsFlatFill(tree: unknown): boolean {
  return everyNode(tree as Node).some((candidate: r<Node>) =>
    modifiersOf(candidate).some((m: r<Modifier>) => m.$type === "background"),
  );
}

/** Whether anything a control draws on iOS is Liquid Glass: every control the kit draws is (C147). */
export function drawsGlass(tree: unknown): boolean {
  return everyNode(tree as Node).some((candidate: r<Node>) =>
    modifiersOf(candidate).some((m) => m.$type === "glassEffect"),
  );
}
