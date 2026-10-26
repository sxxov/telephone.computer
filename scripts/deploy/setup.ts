import {
  choose,
  instructions,
  mark,
  NeedsAnswer,
  pause,
  unattended,
} from "./prompt";
import { partsOf, runner, type Session } from "./session";
import { reportTools, whoami } from "./tools";

// Steps 2 and 3: this Mac's tools, and the owner's Fly and Turso logins. This program installs nothing and never logs in
// for the owner. A run nobody can answer stops here instead of waiting, with the commands to run printed above.

/** Tools, until everything is installed, the owner drops the app builds, or stops. False stops the run. */
export async function checkTools(s: re<Session>): Promise<boolean> {
  const toolDeps = {
    io: s.d.io,
    x: runner(s, false, true),
    home: s.d.home,
    env: s.d.env,
    freeBytes: s.d.freeBytes,
  };
  while (!(await reportTools(toolDeps, partsOf(s.profile)))) {
    if (unattended(s.d.io))
      throw new NeedsAnswer(
        "tools are missing and nobody can install them: run the commands above, then run the same command again (or leave the app builds out with --ios skip --android skip)",
      );
    const next = await choose(
      s.d.io,
      "Some tools are missing.",
      [
        { value: "again", label: "I installed them — check again" },
        { value: "backend", label: "Skip the app builds this time" },
        { value: "stop", label: "Stop here" },
      ],
      "again",
    );
    if (next === "stop") return false;
    if (next === "backend") {
      s.profile.android = "skip";
      s.profile.ios = "skip";
    }
  }
  return true;
}

/** The owner's Fly and Turso logins: this program never logs in for them. */
export async function checkLogins(s: r<Session>) {
  const reader = runner(s, false, true);
  for (const tool of ["fly", "turso"] as const) {
    let account = await whoami(reader, tool);
    while (account === undefined) {
      instructions(s.d.io, `Log in to ${tool === "fly" ? "Fly.io" : "Turso"}`, [
        `Open another Terminal tab and run: ${tool} auth login`,
        "Finish the sign-in in the browser it opens, then come back here.",
      ]);
      await pause(s.d.io, "When you are logged in");
      account = await whoami(reader, tool);
    }
    s.d.io.print(mark.ok(`${tool}: logged in as ${account}`));
  }
}
