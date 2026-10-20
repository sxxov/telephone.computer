import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { Avatar } from "../../components/Avatar";
import { Badge } from "../../components/Badge";
import { BrandLogo } from "../../components/BrandLogo";
import { Icon } from "../../components/Icon";
import { Logo } from "../../components/Logo";
import { NetworkBadge } from "../../components/NetworkBadge";
import { RemovableAvatar } from "../../components/RemovableAvatar";
import { useTheme } from "../../theme/useTheme";
import { Cluster, NOTHING, Note, Variant, Variants } from "../Demo";

const NETWORKS: readonly SourceNetwork[] = [
  "whatsapp",
  "instagram",
  "facebook_messenger",
];

export function AvatarPage() {
  return (
    <Variants>
      <Variant name="Sizes: 32, 40, 52, 72">
        <Cluster>
          {[32, 40, 52, 72].map((size: number) => (
            <Avatar key={size} name="Aisha Rahman" size={size} />
          ))}
        </Cluster>
      </Variant>
      <Variant name="With a network badge">
        <Cluster>
          {NETWORKS.map((network: SourceNetwork) => (
            <Avatar
              key={network}
              name="Tan family"
              size={52}
              network={network}
            />
          ))}
        </Cluster>
      </Variant>
      <Variant name="Shapes on Android: person, group, space, named">
        <Cluster>
          <Avatar name="Aisha Rahman" size={56} shape={{ role: "person" }} />
          <Avatar
            name="Badminton Club"
            size={56}
            shape={{ role: "group" }}
            network="whatsapp"
          />
          <Avatar name="Falcon team" size={56} shape={{ role: "space" }} />
          <Avatar name="Falcon team" size={56} shape="clover4Leaf" />
        </Cluster>
        <Note>iOS avatars are always circles.</Note>
      </Variant>
      <Variant name="A photo seen through a shape (Android), with the page colour around it">
        <Avatar
          name=""
          size={56}
          shape={{ role: "group" }}
          photo={<Icon name="person" size={24} color="mutedForeground" />}
        />
      </Variant>
      <Variant name="A photo, a name with one letter, no name">
        <Cluster>
          <Avatar
            name=""
            size={52}
            photo={<Icon name="person" size={24} color="mutedForeground" />}
          />
          <Avatar name="M" size={52} />
          <Avatar name="" size={52} />
        </Cluster>
      </Variant>
      <Variant name="Long name, and a Chinese and a Malay name">
        <Cluster>
          <Avatar name="Office Q4 launch planning committee" size={52} />
          <Avatar name="陈大文" size={52} />
          <Avatar name="Nur Aisyah binti Abdullah" size={52} />
        </Cluster>
      </Variant>
      <Variant name="Named for a screen reader (label)">
        <Avatar name="Mum" size={52} label="Mum" />
      </Variant>
    </Variants>
  );
}

export function RemovableAvatarPage() {
  return (
    <Variants>
      <Variant name="Default">
        <RemovableAvatar name="Mum" shortName="Mum" onRemove={NOTHING} />
      </Variant>
      <Variant name="With a network badge">
        <RemovableAvatar
          name="Tan family"
          shortName="Tan family"
          network="whatsapp"
          onRemove={NOTHING}
        />
      </Variant>
      <Variant name="Long short name">
        <RemovableAvatar
          name="Office Q4 launch planning committee"
          shortName="Office Q4 launch planning"
          onRemove={NOTHING}
        />
      </Variant>
    </Variants>
  );
}

export function BadgePage() {
  return (
    <Variants>
      <Variant name="Regular counts: 5, 42, 120">
        <Cluster>
          <Badge count={5} />
          <Badge count={42} />
          <Badge count={120} />
        </Cluster>
      </Variant>
      <Variant name="Compact (a tab's corner)">
        <Cluster>
          <Badge count={5} size="compact" />
          <Badge count={120} size="compact" />
        </Cluster>
      </Variant>
      <Variant name="A label, and a long label">
        <Cluster>
          <Badge label="This device" />
          <Badge label="Linked on 4 October 2026" />
        </Cluster>
      </Variant>
      <Variant name="Zero draws nothing">
        <Badge count={0} />
      </Variant>
    </Variants>
  );
}

export function NetworkBadgePage() {
  return (
    <Variants>
      <Variant name="Each network">
        <Cluster>
          {NETWORKS.map((network: SourceNetwork) => (
            <NetworkBadge key={network} network={network} />
          ))}
        </Cluster>
      </Variant>
      <Variant name="In a ring of the colour behind it: card, muted">
        <Cluster>
          <NetworkBadge network="whatsapp" ring="card" />
          <NetworkBadge network="whatsapp" ring="muted" />
        </Cluster>
      </Variant>
      <Variant name="Decorative (the row names the network)">
        <NetworkBadge network="instagram" decorative />
      </Variant>
    </Variants>
  );
}

export function BrandLogoPage() {
  return (
    <Variants>
      <Variant name="56, labelled">
        <Cluster>
          {NETWORKS.map((network: SourceNetwork) => (
            <BrandLogo key={network} network={network} size={56} label />
          ))}
        </Cluster>
      </Variant>
      <Variant name="40 and 24">
        <Cluster>
          {NETWORKS.map((network: SourceNetwork) => (
            <BrandLogo key={network} network={network} size={40} />
          ))}
          {NETWORKS.map((network: SourceNetwork) => (
            <BrandLogo key={`small-${network}`} network={network} size={24} />
          ))}
        </Cluster>
      </Variant>
    </Variants>
  );
}

export function LogoPage() {
  const theme = useTheme();
  return (
    <Variants>
      <Variant name="Mark">
        <Logo variant="mark" />
      </Variant>
      <Variant name="Lockup, 96 tall">
        <Logo variant="lockup" size={96} />
      </Variant>
      <Variant name="Mark, 32 tall">
        <View style={{ padding: theme.space.sm }}>
          <Logo variant="mark" size={32} />
        </View>
      </Variant>
    </Variants>
  );
}
