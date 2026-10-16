import { View } from "react-native";
import { Popover } from "../../../ui/components/Popover";
import { useAnchor } from "../../../ui/components/useAnchor";
import { attachButtonRect } from "../attach-anchor";
import type { AttachChoice } from "../attachment";
import type { ComposerModel } from "../hooks/useComposer";
import type { ReplyContext } from "../reply-context";
import { AttachMenu } from "./AttachMenu";
import { ComposerView } from "./ComposerView";

type ComposerProps = {
  model: ComposerModel;
  /** The reply being written; null when none, or when the person is not replying. */
  reply: ReplyContext | null;
  /** Opens the refine panel; null when there is nothing to refine for. */
  onRefine: (() => void) | null;
};

/** The composer and its attach menu, which opens as a popover pointing at the attach button. */
export function Composer(props: r<ComposerProps>) {
  const anchor = useAnchor();
  const choose = (choice: AttachChoice) => {
    anchor.close();
    props.model.attach(choice);
  };
  return (
    <>
      <View ref={anchor.ref} collapsable={false}>
        <ComposerView
          model={props.model}
          reply={props.reply}
          onAttach={anchor.open}
          onRefine={props.onRefine}
        />
      </View>
      <Popover
        visible={anchor.rect !== null}
        anchor={attachButtonRect(anchor.rect)}
        onClose={anchor.close}
        label="Attach"
        width={220}
      >
        <AttachMenu choices={props.model.attachChoices} onChoose={choose} />
      </Popover>
    </>
  );
}
