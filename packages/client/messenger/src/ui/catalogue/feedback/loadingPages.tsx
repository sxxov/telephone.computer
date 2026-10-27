import { Image } from "expo-image";
import { useEffect, useState, type ReactElement } from "react";
import { View } from "react-native";
import {
  Avatar,
  Button,
  Loader,
  Reveal,
  Row,
  RowSkeleton,
  Shimmer,
  Skeleton,
  Text,
  type AvatarProps,
} from "../../index";
import { useTheme } from "../../theme/useTheme";
import { Bleed, Variant, Variants } from "../Demo";
import { SAMPLE_PICTURE } from "../sampleImage";

/** Each skeleton beside the component it stands for, at the same size (OWN-6): the real one first, its placeholder after. */
function Pair(props: r<{ children: [ReactElement, ReactElement] }>) {
  const theme = useTheme();
  const [real, placeholder] = props.children;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: theme.spacing[6],
      }}
    >
      <View style={{ flex: 1 }}>{real}</View>
      <View style={{ flex: 1 }}>{placeholder}</View>
    </View>
  );
}

const TEXT_STYLES = ["rowTitle", "body", "supporting", "caption"] as const;

const AVATARS: readonly AvatarProps["size"][] = ["chatRow", "list", "inline"];

/**
 * The loading convention (OWN-6, T13): every placeholder beside what it stands
 * for, in one shimmer, the band crossing all of them at once. Largest text: the
 * lines and rows follow it, the same height as the real ones.
 */
export function SkeletonPage() {
  const theme = useTheme();
  return (
    <Shimmer label="Loading">
      <Variants>
        {TEXT_STYLES.map((style: (typeof TEXT_STYLES)[number]) => (
          <Variant
            key={style}
            name={`Line, the ${style} style, beside its text`}
          >
            <Pair>
              <Text textStyle={style} lines={1}>
                Makan tengah hari
              </Text>
              <Skeleton.Line textStyle={style} />
            </Pair>
          </Variant>
        ))}
        <Variant name="Three lines of a block take the seeded widths (92, 74, 56 %)">
          <View>
            <Skeleton.Line textStyle="body" seed={0} />
            <Skeleton.Line textStyle="body" seed={1} />
            <Skeleton.Line textStyle="body" seed={2} />
          </View>
        </Variant>
        {AVATARS.map((size: AvatarProps["size"]) => (
          <Variant key={size} name={`Circle, the ${size} avatar, beside it`}>
            <Pair>
              <Avatar name="Mei Tan" size={size} />
              <Skeleton.Circle size={size} />
            </Pair>
          </Variant>
        ))}
        <Variant name="Block, a photo, beside the photo at the same size">
          <Pair>
            <Image
              source={{ uri: SAMPLE_PICTURE }}
              style={{
                width: 96,
                height: 96,
                borderRadius: theme.radius.thumbnail,
              }}
            />
            <Skeleton.Block width={96} height={96} corner="thumbnail" />
          </Pair>
        </Variant>
      </Variants>
    </Shimmer>
  );
}

/** A wait that comes and goes on a press, to see the loader's rule: nothing for 300 ms, then up for at least 500. */
function useWait(): [boolean, () => void] {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setBusy(false), 1200);
    return () => clearTimeout(timer);
  }, [busy]);
  return [busy, () => setBusy(true)];
}

/** A wait that begins again and again: `wait` ms busy, then `rest` ms idle, so a recording sees the loader come and go. */
function useLoop(wait: number, rest: number): boolean {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const timer = setTimeout(
      () => setBusy((was: boolean) => !was),
      busy ? wait : rest,
    );
    return () => clearTimeout(timer);
  }, [busy, wait, rest]);
  return busy;
}

/** One loader on a loop, named by what the rule does to it. */
function Looping(props: r<{ name: string; wait: number }>) {
  const busy = useLoop(props.wait, 1500);
  return (
    <Variant name={props.name}>
      <Loader busy={busy} label="Reading your chats" />
    </Variant>
  );
}

export function LoaderPage() {
  const [busy, start] = useWait();
  const [quick, startQuick] = useWait();
  return (
    <Variants>
      <Variant name="A wait of 1.2 s: the loader comes up after 300 ms and keeps its room before">
        <Loader busy={busy} label="Reading your chats" />
        <Button label="Wait 1.2 s" onPress={start} />
      </Variant>
      <Variant name="Idle: nothing shows, the room is kept">
        <Loader busy={false} label="Reading your chats" />
      </Variant>
      <Variant name="Large, alone in a region of unknown shape">
        <Loader busy={quick} size="large" label="Preparing suggestions" />
        <Button label="Wait 1.2 s, large" onPress={startQuick} />
      </Variant>
      <Looping name="Loop: a wait of 0.2 s never shows a loader" wait={200} />
      <Looping
        name="Loop: a wait of 0.35 s shows it at 0.3 s and keeps it until 0.8 s"
        wait={350}
      />
      <Looping
        name="Loop: a wait of 1.2 s shows it at 0.3 s and ends it at 1.2 s"
        wait={1200}
      />
    </Variants>
  );
}

/**
 * A skeleton replaced by its content: it cross-fades in place, the same box,
 * about 200 ms; the replay shows it again. It starts waiting, so a recording of
 * the page opening shows the whole sequence.
 */
export function RevealPage() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setReady(true), 1500);
    return () => clearTimeout(timer);
  }, [ready]);
  return (
    <Variants>
      <Variant name="A chat row, then its skeleton's replacement (1.5 s)">
        <Bleed>
          <Shimmer>
            <Reveal
              ready={ready}
              skeleton={
                <RowSkeleton density="chat" leading="avatar" subtitle time />
              }
            >
              <Row
                density="chat"
                title="Project Falcon"
                subtitle="Mei: Lychee season starts next week"
                leading={{ kind: "avatar", name: "Project Falcon" }}
                meta={{ time: "09:41" }}
              />
            </Reveal>
          </Shimmer>
        </Bleed>
        <Button label="Replay" onPress={() => setReady(false)} />
      </Variant>
    </Variants>
  );
}
