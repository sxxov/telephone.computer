import { PrimaryButton } from "../../components/PrimaryButton";
import { SecondaryButton } from "../../components/SecondaryButton";
import { PillButton } from "../../components/PillButton";
import { GlassIconButton } from "../../components/GlassIconButton";
import { Fab } from "../../components/Fab";
import { RowAction } from "../../components/RowAction";
import { useTheme } from "../../theme/useTheme";
import { Cluster, NOTHING, Note, Variant, Variants } from "../Demo";

const LONG =
  "Continue with the Falcon team's import and pick the chats to share";

export function PrimaryButtonPage() {
  return (
    <Variants>
      <Variant name="Medium (default)">
        <PrimaryButton label="Continue" onPress={NOTHING} />
      </Variant>
      <Variant name="Small">
        <PrimaryButton label="Add" size="small" onPress={NOTHING} />
      </Variant>
      <Variant name="Disabled">
        <PrimaryButton label="Continue" disabled onPress={NOTHING} />
      </Variant>
      <Variant name="Disabled, small">
        <PrimaryButton label="Add" size="small" disabled onPress={NOTHING} />
      </Variant>
      <Variant name="Long label">
        <PrimaryButton label={LONG} onPress={NOTHING} />
      </Variant>
    </Variants>
  );
}

export function SecondaryButtonPage() {
  return (
    <Variants>
      <Variant name="Glass (default)">
        <SecondaryButton label="See all plans" onPress={NOTHING} />
      </Variant>
      <Variant name="Glass, destructive">
        <SecondaryButton label="Leave Space" destructive onPress={NOTHING} />
      </Variant>
      <Variant name="Glass, disabled">
        <SecondaryButton label="See all plans" disabled onPress={NOTHING} />
      </Variant>
      <Variant name="Text">
        <SecondaryButton
          label="Restore purchase"
          variant="text"
          onPress={NOTHING}
        />
      </Variant>
      <Variant name="Text, destructive">
        <SecondaryButton
          label="Delete"
          variant="text"
          destructive
          onPress={NOTHING}
        />
      </Variant>
      <Variant name="Text, disabled">
        <SecondaryButton
          label="Restore purchase"
          variant="text"
          disabled
          onPress={NOTHING}
        />
      </Variant>
      <Variant name="Long label">
        <SecondaryButton label={LONG} onPress={NOTHING} />
      </Variant>
    </Variants>
  );
}

export function PillButtonPage() {
  return (
    <Variants>
      <Variant name="Pill (default), with and without an icon">
        <Cluster>
          <PillButton label="Link" onPress={NOTHING} />
          <PillButton label="Link" icon="add" onPress={NOTHING} />
        </Cluster>
      </Variant>
      <Variant name="Text">
        <Cluster>
          <PillButton label="Copy code" variant="text" onPress={NOTHING} />
          <PillButton
            label="Copy code"
            icon="copy"
            variant="text"
            onPress={NOTHING}
          />
        </Cluster>
      </Variant>
      <Variant name="Filled">
        <Cluster>
          <PillButton label="Refine" variant="filled" onPress={NOTHING} />
          <PillButton
            label="Refine"
            icon="wand"
            variant="filled"
            onPress={NOTHING}
          />
        </Cluster>
      </Variant>
      <Variant name="Disabled: pill, text, filled">
        <Cluster>
          <PillButton label="Link" disabled onPress={NOTHING} />
          <PillButton
            label="Copy code"
            variant="text"
            disabled
            onPress={NOTHING}
          />
          <PillButton
            label="Refine"
            variant="filled"
            disabled
            onPress={NOTHING}
          />
        </Cluster>
      </Variant>
      <Variant name="Long label">
        <PillButton
          label="Link another chat app"
          icon="add"
          onPress={NOTHING}
        />
      </Variant>
    </Variants>
  );
}

export function GlassIconButtonPage() {
  return (
    <Variants>
      <Variant name="Regular">
        <Cluster>
          <GlassIconButton icon="compose" label="Compose" onPress={NOTHING} />
          <GlassIconButton icon="search" label="Search" onPress={NOTHING} />
          <GlassIconButton label="More" onPress={NOTHING} />
        </Cluster>
      </Variant>
      <Variant name="Small">
        <Cluster>
          <GlassIconButton
            icon="add"
            label="New Space"
            size="small"
            onPress={NOTHING}
          />
          <GlassIconButton
            icon="close"
            label="Close"
            size="small"
            onPress={NOTHING}
          />
        </Cluster>
      </Variant>
      <Variant name="Disabled">
        <Cluster>
          <GlassIconButton
            icon="compose"
            label="Compose"
            disabled
            onPress={NOTHING}
          />
          <GlassIconButton
            icon="add"
            label="New Space"
            size="small"
            disabled
            onPress={NOTHING}
          />
        </Cluster>
      </Variant>
    </Variants>
  );
}

export function FabPage() {
  const ios = useTheme().platform === "ios";
  return (
    <Variants>
      <Variant name="Icon only">
        <Fab icon="add" label="New chat" onPress={NOTHING} />
      </Variant>
      <Variant name="Extended">
        <Fab icon="compose" label="New chat" extended onPress={NOTHING} />
      </Variant>
      <Variant name="Extended, long label">
        <Fab
          icon="newGroup"
          label="Start a new Space with the Falcon team"
          extended
          onPress={NOTHING}
        />
      </Variant>
      {ios && (
        <Note>
          iOS draws no FAB: its screen puts the action in the toolbar.
        </Note>
      )}
    </Variants>
  );
}

export function RowActionPage() {
  return (
    <Variants>
      <Variant name="Default">
        <RowAction label="Clear" onPress={NOTHING} />
      </Variant>
      <Variant name="Destructive">
        <RowAction label="Revoke" destructive onPress={NOTHING} />
      </Variant>
      <Variant name="Disabled">
        <Cluster>
          <RowAction label="Clear" disabled onPress={NOTHING} />
          <RowAction label="Revoke" destructive disabled onPress={NOTHING} />
        </Cluster>
      </Variant>
      <Variant name="Long label">
        <RowAction
          label="Remove this device from the account"
          onPress={NOTHING}
        />
      </Variant>
    </Variants>
  );
}
