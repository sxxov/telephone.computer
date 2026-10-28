import { useState } from "react";
import {
  Art,
  Avatar,
  BrandPage,
  Callout,
  FlowPage,
  FormSection,
  HeroIcon,
  IconList,
  ListHeader,
  SignInProviders,
  Stack,
  TextField,
  WebPage,
  type BrandPageProps,
  type FlowPageProps,
  type WebPageProps,
} from "../../index";
import { NOTHING } from "../Demo";
import { useQuery } from "./samples";

const { ArtFrame, Rings, Disc } = Art;

/** A picture for the samples: soft rings round a hero disc. */
function Picture(props: r<{ icon: "bell" | "memory" | "check" }>) {
  return (
    <ArtFrame>
      <Rings fill="tint" />
      <Disc
        place={{ left: 127, top: 92 }}
        size={96}
        icon={props.icon}
        fill="tint"
        hero
      />
    </ArtFrame>
  );
}

/** A step: title, subtitle, step progress, illustration, content, a footnote, Skip in the bar and the action. */
function Step() {
  const page: Omit<FlowPageProps, "children"> = {
    title: "Name Your Space",
    subtitle: "A Space shares memories from chats you choose.",
    illustration: <HeroIcon icon="people" />,
    step: { step: 2, count: 4 },
    note: "You can rename it any time in the Space's settings.",
    skip: { onPress: NOTHING },
    action: {
      primary: { label: "Continue", onPress: NOTHING },
    },
  };
  return (
    <FlowPage {...page}>
      <Callout
        tone="info"
        body="Members see memories only from the chats you add."
      />
    </FlowPage>
  );
}

/**
 * A page of native groups: a lead block the person uses (a photo), a text field, and the footnote. Continue goes on to a
 * second stage with two actions, so the action's press with the keyboard up, and the next stage's actions as the keyboard
 * leaves, can be seen here and not only on a first-run page whose Continue changes the account.
 */
function FormStep() {
  const [name, setName] = useState("Aisha Rahman");
  const [saved, setSaved] = useState(false);
  if (saved)
    return (
      <FlowPage
        key="saved"
        title="Name Saved"
        subtitle={`${name} will see the Spaces you invite them to.`}
        illustration={<HeroIcon icon="check" />}
        action={{
          primary: { label: "Done", onPress: NOTHING },
          secondary: { label: "Change Name", onPress: () => setSaved(false) },
        }}
      />
    );
  return (
    <FlowPage
      key="form"
      title="About You"
      subtitle="We filled in your name from Apple. Add a photo if you like."
      form
      lead={
        <Stack align="center">
          <Avatar name={name} size="header" addBadge />
        </Stack>
      }
      note="Your name is shown to people you invite to a Space."
      action={{ primary: { label: "Continue", onPress: () => setSaved(true) } }}
    >
      <FormSection fields>
        <TextField label="Name" kind="name" value={name} onChange={setName} />
      </FormSection>
    </FlowPage>
  );
}

/** A long plain page that rests at its end: what its action answers (the permissions) is above the action at any text size. */
function RestsAtEnd() {
  return (
    <FlowPage
      title="Link Instagram"
      subtitle="You sign in on Instagram's own page, in a secure window, then come back here."
      restAtEnd
      action={{
        primary: { label: "Continue with Instagram", onPress: NOTHING },
      }}
    >
      <Stack gap="section">
        <IconList
          items={[
            {
              icon: "lock",
              text: "Opens in a secure window on this phone",
              detail:
                "You type your password on Instagram's page, never in this app.",
            },
            {
              icon: "phone",
              text: "Only a sign-in token stays on this phone",
              detail: "Your password is not kept anywhere.",
            },
            {
              icon: "memory",
              text: "Memories come only from chats you choose",
              detail:
                "Those chats are processed to make memories, then discarded.",
            },
          ]}
        />
        <Stack>
          <ListHeader
            title="telephone.computer is asking to link this account."
            first
            flush
          />
          <IconList
            items={[
              { icon: "check", text: "Read your messages, on this phone" },
              { icon: "check", text: "Send a message only when you tap Send" },
            ]}
          />
        </Stack>
      </Stack>
    </FlowPage>
  );
}

const PAGES = [
  {
    title: "One Inbox",
    subtitle: "Every chat app in one calm list.",
    icon: "check",
  },
  {
    title: "Memories That Help",
    subtitle: "Facts become memories.",
    icon: "memory",
  },
  { title: "Get a Nudge", subtitle: "Only when a reply is due.", icon: "bell" },
] as const;

/** Pages the person swipes, with Skip and the page indicator over the action. */
function PagedStep() {
  const [page, setPage] = useState(0);
  const last = page === PAGES.length - 1;
  return (
    <FlowPage
      title={PAGES[page]?.title ?? ""}
      {...(last ? {} : { skip: { onPress: NOTHING } })}
      pages={{
        items: PAGES.map((each) => ({
          subtitle: each.subtitle,
          illustration: <Picture icon={each.icon} />,
        })),
        current: page,
        onChange: setPage,
      }}
      action={{
        primary: {
          label: last ? "Continue" : "Next",
          onPress: () => setPage(Math.min(PAGES.length - 1, page + 1)),
        },
      }}
    />
  );
}

/**
 * A first-run or new-Space step (`FlowStack` is the stack these pages run
 * in: its routes' titles and bar): `?variant=form` is a page of native
 * groups with a lead block, `?variant=pages` a pager with Skip and the page
 * indicator, `?variant=rests-at-end` a long page that opens scrolled to its
 * end, and the default a plain step with its step progress.
 */
export function FlowPagePage() {
  const variant = useQuery().variant;
  if (variant === "form") return <FormStep />;
  if (variant === "pages") return <PagedStep />;
  if (variant === "rests-at-end") return <RestsAtEnd />;
  return <Step />;
}

/** The welcome: the lockup in the middle, the sign-in buttons with the terms at the foot (`?variant=signing-in`: the wait). */
export function BrandPagePage() {
  const signingIn = useQuery().variant === "signing-in";
  const page: BrandPageProps = {
    children: (
      <SignInProviders
        providers={{ apple: true, google: true }}
        signingIn={signingIn}
        onChoose={NOTHING}
        legal={{ onOpen: NOTHING }}
      />
    ),
  };
  return <BrandPage {...page} />;
}

/** Someone else's page in the app: the host as the title, Cancel and Done, a notice, and a page that did not load. */
export function WebPagePage() {
  const page: WebPageProps = {
    title: "www.instagram.com",
    source: { url: "https://www.instagram.com/accounts/login/" },
    reloads: 0,
    close: { label: "Cancel sign-in", onPress: NOTHING },
    done: { label: "Done", onPress: NOTHING },
    notice: {
      text: "You're not signed in yet. Finish signing in on the page, then tap Done.",
    },
    failed: {
      title: "The page did not load",
      body: "Check your connection, then try again.",
      action: { label: "Try again", onPress: NOTHING },
    },
    admit: () => false,
    onNavigated: NOTHING,
    onLoadError: NOTHING,
  };
  return <WebPage {...page} />;
}
