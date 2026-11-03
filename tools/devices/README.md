# Devices

Owned by the device lab engineer. Each command below is a one-liner that a `mise` task can wrap (V1-01). They assume the
PATH from the owner's `~/.zshrc`: `$ANDROID_HOME/{emulator,platform-tools,cmdline-tools/latest/bin}`.

## `telephone-wa-primary`: the test number's WhatsApp primary

The test number's WhatsApp primary device (RFC §9.2 item 7, D8). Our apps link to it as companions.

**WhatsApp's four companion slots.** Unlink a slot before linking anything else to it.

| Slot | Holder |
| --- | --- |
| 1 | the dev client or the recorder; since 2026-11-03, the recorder on the Mac (`connector-runtime/go/mobile/cmd/recorder`, V1-14), listed as "Telephone Computer" |
| 2 | the Android app on an emulator; during V1-16, today's Android build |
| 3 | the iOS app on the Simulator |
| 4 | the v3 build on the owner's iPhone (from V1-23) |

**Serial `emulator-5584`.** An emulator started without `-port` takes the lowest free even port from 5554, which is
where other emulators land (the shared `emulator-5554` belongs to another project). adb finds emulators by itself only
up to 5584. Pinning the top of that range keeps the serial stable and out of their way. Never start another emulator on
5584.

```sh
# Start headless. It blocks: agents run it in the background. For a window (the owner), drop -no-window.
emulator -avd telephone-wa-primary -port 5584 -no-snapshot -no-boot-anim -crash-report-mode never -no-window
# Wait until booted. On the first boot after a wipe, adb drops the device once; this rides it out.
until [ "$(adb -s emulator-5584 shell getprop sys.boot_completed 2>/dev/null)" = 1 ]; do sleep 2; done
# Open WhatsApp
adb -s emulator-5584 shell monkey -p com.whatsapp -c android.intent.category.LAUNCHER 1
# Stop: Android shuts down cleanly, then the emulator exits
adb -s emulator-5584 shell svc power shutdown; adb -s emulator-5584 wait-for-disconnect
```

- **Link a companion** (one link-state owner at a time): the companion asks for a pairing code for the test number
  (whatsmeow's `PairPhone`). On the primary, open WhatsApp > More options > Linked devices > Link a device > Link with
  phone number instead, and type the code. To unlink, log out from the companion, or tap the device on that screen.
- **Every 10 days at most:** start it, open WhatsApp, leave it 10 minutes, stop it. WhatsApp logs companions out after
  14 days without the primary.
- **Cold boot only.** A quickboot snapshot restored after a crash would roll WhatsApp's encryption state back, and each
  snapshot costs 3 GB of disk. `-no-snapshot` stops saves. The AVD's `fastboot`/`firstboot` keys force cold boot even
  from Android Studio.
- **Headless unless a person needs the screen.** macOS throttles an emulator whose window is hidden.
- **Disk.** Data is capped at 6 GB, the image's minimum (a 4 GB setting was raised on boot). The overlay never returns
  space to the host, so expect it to grow toward 6 GB. Keep WhatsApp's media auto-download off here:
  companions fetch media themselves.
- Never `adb kill-server`: it drops other projects' reverse mappings.

**Recreate.** This loses the registration: the owner repeats O-1, and every companion relinks.
`avdmanager create avd -n telephone-wa-primary -k 'system-images;android-36;google_apis_playstore;arm64-v8a' -d pixel_8`
Then set these keys in `~/.android/avd/telephone-wa-primary.avd/config.ini`:
- `hw.ramSize=3072`
- `hw.keyboard=yes`: the owner types the code on the Mac keyboard
- `hw.gpu.enabled=yes`, `hw.gpu.mode=host`
- `hw.audioInput=no`, `hw.audioOutput=no`, `hw.sdCard=no`
- `fastboot.forceColdBoot=yes`, `fastboot.forceFastBoot=no`
- `firstboot.bootFromLocalSnapshot=no`, `firstboot.bootFromDownloadableSnapshot=no`, `firstboot.saveToLocalSnapshot=no`
