import { Row, RowSkeleton, Shimmer, type RowProps } from "../../index";
import { Bleed, Variant, Variants } from "../Demo";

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
      </Variants>
    </Shimmer>
  );
}
