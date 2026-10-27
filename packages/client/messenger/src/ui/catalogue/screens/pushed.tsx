import { PushedScreen } from "../../index";
import { Text } from "../../primitives/Text";
import { Note, Variant, Variants } from "../Demo";

/**
 * A pushed route's first frame (the push rule, OWN-6): its skeleton, light enough to commit at once so the push starts
 * the frame after the tap, then its content once the push has ended. The demo opens with the skeleton and takes the
 * content when this page's own push ends.
 */
export function PushedScreenPage() {
  return (
    <Variants>
      <Variant name="Skeleton first, content when the push has ended">
        <PushedScreen skeleton={<Text textStyle="body">Skeleton</Text>}>
          <Text textStyle="body">Content</Text>
        </PushedScreen>
      </Variant>
      <Note>
        The route's first frame is its own skeleton at the content's final size;
        no row waits pressed while the content mounts.
      </Note>
    </Variants>
  );
}
