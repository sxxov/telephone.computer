import { View } from "react-native";
import { HIDDEN } from "../primitives/a11y";
import { SpinnerView, type SpinnerProps } from "./Spinner";
import { useLoaderVisible } from "./useLoaderVisible";

type LoaderProps = SpinnerProps & {
  /** Waiting for something now: the region's data, or an action in flight. */
  busy: boolean;
};

/**
 * The loader (OWN-6, T13), for a region whose shape is unknown or an action in
 * flight (a Try again, a sheet's body, a button's pending state); content whose
 * shape is known shows a skeleton instead. iOS's spinner, Android's M3
 * Expressive loading indicator (`Spinner`). It keeps its room whether or not it
 * is showing, so its coming and going moves nothing.
 */
export function Loader(props: r<LoaderProps>) {
  const visible = useLoaderVisible(props.busy);
  const { busy: _busy, ...spinner } = props;
  return (
    <View style={{ opacity: visible ? 1 : 0 }} {...(visible ? {} : HIDDEN)}>
      <SpinnerView {...spinner} />
    </View>
  );
}
