import type { SourceNetwork } from "@common/contracts/source";
import { Row } from "../../lists/Row";

export type MemoryRowProps = {
  title: string;
  /** The words of the memory or of the message it cites. */
  excerpt?: string;
  /** When, as words. */
  time?: string;
  /** The network of the chat it comes from. */
  network?: SourceNetwork;
  onPress?: () => void;
};

/** One memory, the same in search, Sources and the memory sheet. Its shape is UL-22's to settle. */
export function MemoryRow(props: r<MemoryRowProps>) {
  return (
    <Row
      density="setting"
      title={props.title}
      lines={2}
      leading={
        props.network === undefined
          ? { kind: "icon", icon: "memory" }
          : { kind: "logo", network: props.network }
      }
      {...(props.excerpt === undefined ? {} : { subtitle: props.excerpt })}
      {...(props.time === undefined ? {} : { meta: { time: props.time } })}
      {...(props.onPress === undefined ? {} : { onPress: props.onPress })}
    />
  );
}
