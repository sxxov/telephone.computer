type Guest = {
  cpu_kind: "shared" | "performance";
  cpus: number;
  memory_mb: number;
};

/**
 * A worker machine's full Machines API config (C103): a pinned image, no restart,
 * an ephemeral root filesystem and no volumes, so every update reboots it clean.
 * The http service lets the Fly proxy route `fly-replay` to the machine but never
 * boots (autostart) or suspends (autostop) one.
 */
export type WorkerMachineConfig = {
  image: string;
  env: Readonly<Record<string, string>>;
  restart: { policy: "no" };
  auto_destroy: false;
  guest: Guest & { persist_rootfs: "never" };
  mounts: readonly [];
  services: readonly [
    {
      protocol: "tcp";
      internal_port: number;
      autostart: false;
      autostop: "off";
      ports: readonly [
        { port: 80; handlers: readonly ["http"] },
        { port: 443; handlers: readonly ["tls", "http"] },
      ];
    },
  ];
};

export function workerMachineConfig(
  input: r<{
    image: string;
    guest: Guest;
    port: number;
    env: Record<string, string>;
  }>,
): WorkerMachineConfig {
  return {
    image: input.image,
    env: input.env,
    restart: { policy: "no" },
    auto_destroy: false,
    guest: { ...input.guest, persist_rootfs: "never" },
    mounts: [],
    services: [
      {
        protocol: "tcp",
        internal_port: input.port,
        autostart: false,
        autostop: "off",
        ports: [
          { port: 80, handlers: ["http"] },
          { port: 443, handlers: ["tls", "http"] },
        ],
      },
    ],
  };
}
