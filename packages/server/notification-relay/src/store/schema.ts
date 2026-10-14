import type { PushDestination } from "@common/contracts/http/push";
import type { SourceNetwork } from "@common/contracts/source";

export interface RelaySchema {
  push_registrations: {
    id: string;
    endpoint_digest: string;
    manage_digest: string;
    user_id: string;
    device_id: string;
    network: SourceNetwork;
    platform: PushDestination["platform"];
    environment: "production" | "sandbox" | null;
    destination: string;
    created_at: number;
    updated_at: number;
    revoked_at: number | null;
    revoke_reason: "device" | "destination_invalid" | null;
  };
  revoked_devices: {
    user_id: string;
    device_id: string;
    revoked_at: number;
  };
  push_deliveries: {
    registration_id: string;
    message_digest: string;
    claimed_at: number;
    sent_at: number | null;
  };
}
