# 0007 · Refuse committed executables and archives

**Problem.** V1-27's first round committed a 3.6 MB Mach-O build of `tools/generate` at the root, and neither
`mise run check` nor the gate saw it. Every check reads source; none reads what a file is. A committed executable is
code that no rule reads, an archive can carry any, and every clone pays its size. The check was added in V1-27's third
round without this proposal, which `docs/team.md` requires of a new rule.

**Proposal.** `check:binaries` (`tools/binaries`) fails on any file git lists, tracked or new but not ignored,
anywhere in the repository, whose first bytes are one of `tools/binaries.Formats`:
- **Mach-O**, thin and universal, 32- and 64-bit, in both byte orders, from `debug/macho`'s numbers and the 64-bit
  universal one it lacks. Java class files start as a universal Mach-O does, and are compiled code too.
- **ELF**, from `debug/elf`.
- **PE**: a DOS header holding a PE signature where the header says, so text that starts with the same letters passes.
- **ar archives**: static libraries, such as an iOS `.a`.
- **zip archives**, and so jar, aar, apk and ipa: a zip's contents are read by no rule, and these four hold compiled
  code. The apps take the core as a build's `.aar` and `.xcframework` under the ignored `.build/`, never committed.
- **WebAssembly modules**: compiled code a runtime executes.

Not refused: scripts, which are text that review reads; images and other data; a dex file outside an apk, which no
build here writes alone.

**Where it runs.** In `mise run check`, and so in the gate, beside `check:suppressions`. It reads only what
`git.Files` lists, so an ignored build folder is never read, nor a symlink or a submodule.

**Cost.** About 1 s, mostly compiling the tool: it reads the first bytes of about 4,000 files, and a few more of one
that starts as a DOS header. The repository holds none of these formats, so the rule lands with no fix and no
baseline. It has a marked fixture case per format and for each look-alike, and the meta-test lists the task.

**Allowlist.** `tools/binaries.Allowed`, paths from the root, starts empty. A file the repository must hold, such as a
signed framework or a Gradle wrapper jar, comes by its own proposal, which says why no pinned tool can fetch or build
it.

**Options.**
1. **The check** (proposed). Undo: delete the task, the tool and its fixture.
2. **Review alone.** A reviewer reads a diff's text; a binary shows as one line, which is how the 3.6 MB file passed.

**Who decides.** The chief architect. The tooling engineer owns `tools/` and the task. If declined, `check:binaries`
and its fixture come out of V1-27.
