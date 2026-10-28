import {
  MemoryRow,
  MemoryRowSkeleton,
  Row,
  RowSkeleton,
  Shimmer,
  type RowProps,
} from "../../index";
import { Bleed, NOTHING, Variant, Variants } from "../Demo";

/** Each row beside its placeholder (OWN-6): the density's own height, avatar, padding and lines. */
const ROWS: readonly {
  name: string;
  row: Omit<RowProps, "density">;
  skeleton: r<{
    density: RowProps["density"];
    subtitle?: boolean;
    time?: boolean;
  }>;
}[] = [
  {
    name: "A chat: avatar, name, time and preview (the chat row)",
    row: {
      title: "Project Falcon",
      subtitle: "Mei: Lychee season starts next week",
      leading: { kind: "avatar", name: "Project Falcon" },
      meta: { time: "09:41" },
    },
    skeleton: { density: "chat", subtitle: true, time: true },
  },
  {
    name: "A person: avatar, name and number",
    row: {
      title: "Mei Tan",
      subtitle: "+60 12-555 0100",
      leading: { kind: "avatar", name: "Mei Tan" },
    },
    skeleton: { density: "contact", subtitle: true },
  },
];

export function RowSkeletonPage() {
  return (
    <Shimmer label="Loading">
      <Variants>
        {ROWS.map(({ name, row, skeleton }) => (
          <Variant key={name} name={name}>
            <Bleed>
              <Row density={skeleton.density} {...row} />
              <RowSkeleton {...skeleton} leading="avatar" />
            </Bleed>
          </Variant>
        ))}
        <Variant name="A memory: its words, whose and from where, the Space; then its placeholder at the same height">
          <Bleed>
            <MemoryRow
              text="Mei is allergic to peanuts, so the lychee tart for Friday needs a nut-free base."
              owner="Shared by Mei"
              source={{ title: "Tan family · 12 Oct", network: "whatsapp" }}
              space="Family Space"
              sources="2 sources"
              onPress={NOTHING}
            />
            <MemoryRowSkeleton />
          </Bleed>
        </Variant>
      </Variants>
    </Shimmer>
  );
}
