package main

import (
	"bytes"
	"cmp"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"

	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/lock"
	"telephone.computer/tools/internal/mise"
	"telephone.computer/tools/internal/passes"
)

// rootWord stands for the repository's folder in the key, so a run line or a variable that names the worktree it runs
// in keys alike in every worktree, as mise.toml writes {{config_root}}.
const rootWord = "{{config_root}}"

// keyedPrefixes and keyedNames are the environment variables the key holds: those the toolchains and our tasks read
// (Go, cgo, the JDK, Gradle, the Android SDK, Xcode's folder, mise's profile, our own settings). The rest of an
// agent's environment differs from session to session, and keying it would reuse nothing across worktrees.
var (
	keyedPrefixes = []string{"GO", "CGO_", "JAVA_", "GRADLE_", "ANDROID_", "TELEPHONE_"}
	keyedNames    = []string{"DEVELOPER_DIR", "SDKROOT", "MISE_ENV", "DEV_SERVER_PORT", "FAKE_TIMELINE"}
	// unkeyedNames say where a run happens, never what it answers: the heavy slot it runs in, and reuse's own switch.
	unkeyedNames = []string{lock.SlotVar, passes.OffVar}
)

// hashKey returns the SHA-256, in hex, over what decides the run's answer: the task's name and folder; args as run,
// with the repository's folder written as rootWord; the keyed environment; the Go and Xcode versions; reuse's own
// executable, so no pass a different reuse keyed answers this one; and each input file's path, mode and blob id as the
// work tree holds it, tracked or not, ignored ones left out. With base it holds the inputs as the merge base with base
// holds them too. A task with no sources, or a glob that matches nothing, has no key: its list is wrong, and the run
// must not stand on it.
func (j Job) hashKey(args []string, base string) (string, error) {
	globs, err := resolveKeySources(j.Task, j.Root)
	if err != nil {
		return "", err
	}
	return j.hashInputs(globs, args, base, nil)
}

// hashPartKey returns part's key: hashKey's over the task's sources and the part's together, which also holds the
// part's name and the arguments its run adds. args is the command as the task writes it, whichever parts a run adds,
// so a part keys alike however many others missed beside it.
func (j Job) hashPartKey(args []string, base string, part Part) (string, error) {
	if part.Unkeyed != nil {
		return "", part.Unkeyed
	}
	shared, err := resolveKeySources(j.Task, j.Root)
	if err != nil {
		return "", err
	}
	own, err := resolveKeySources(part.Task, j.Root)
	if err != nil {
		return "", err
	}
	return j.hashInputs(slices.Concat(shared, own), args, base, slices.Concat([]string{part.Task.Name}, part.Args))
}

// resolveKeySources returns task's sources from root, refusing a task with no source to key by.
func resolveKeySources(task mise.Task, root string) ([]string, error) {
	globs, err := mise.ResolveSources(task, root)
	if err != nil {
		return nil, err
	}
	if !slices.ContainsFunc(globs, func(glob string) bool { return !strings.HasPrefix(glob, "!") }) {
		return nil, fmt.Errorf("task %s declares no sources", task.Name)
	}
	return globs, nil
}

// hashInputs returns the key hashKey describes, over the files globs match, and over part, a part's name and
// arguments, when it has one.
func (j Job) hashInputs(globs, args []string, base string, part []string) (string, error) {
	inputs, err := listInputs(j.Root, globs)
	if err != nil {
		return "", err
	}
	h := sha256.New()
	write := func(kind string, parts ...string) {
		_, _ = fmt.Fprintf(h, "%s\x00%s\n", kind, strings.Join(parts, "\x00"))
	}
	dir, err := filepath.Rel(mise.ResolvePath(j.Root), mise.ResolvePath(cmp.Or(j.Task.Dir, j.Root)))
	if err != nil {
		return "", err
	}
	write("task", j.Task.Name, filepath.ToSlash(dir))
	write("run", j.replaceRoot(args)...)
	if part != nil {
		write("part", part...)
	}
	for _, entry := range j.selectEnv() {
		write("env", entry)
	}
	write("go", runtime.Version(), runtime.GOOS, runtime.GOARCH)
	self, err := hashExecutable()
	if err != nil {
		return "", err
	}
	write("reuse", self)
	xcode, err := readXcodeVersion(j.Env)
	if err != nil {
		return "", err
	}
	write("xcode", xcode)
	for _, input := range inputs {
		write("file", input.path, input.id)
	}
	if base != "" {
		based, err := listBaseInputs(j.Root, base, globs)
		if err != nil {
			return "", err
		}
		for _, input := range based {
			write("base", input.path, input.id)
		}
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// input is one file of a key: its path from the repository's folder, whether git tracks it, and its mode and blob id,
// as git writes them. Whether it is tracked decides some answers on its own: check:links reads tracked Markdown alone,
// so staging a new file changes its answer, though not its bytes.
type input struct{ path, id string }

// listInputs returns the files globs match in root's work tree, in path order: each tracked file git's index holds as
// it is on disk by the index's blob id, and each other one, changed, untracked, or one git was told to assume
// unchanged, by the blob id of its bytes. A file the index holds that is gone from disk is no input.
func listInputs(root string, globs []string) ([]input, error) {
	staged, err := git.RunRaw(root, nil, "ls-files", "-z", "--stage", "-v")
	if err != nil {
		return nil, err
	}
	untracked, err := git.RunRaw(root, nil, "ls-files", "-z", "--others", "--exclude-standard")
	if err != nil {
		return nil, err
	}
	changed, err := git.RunRaw(root, nil, "diff-files", "-z", "--name-only")
	if err != nil {
		return nil, err
	}
	differs := map[string]bool{}
	for _, file := range splitNul(changed) {
		differs[file] = true
	}
	var matched []string
	var inputs []input
	for _, entry := range splitNul(staged) {
		// "H 100644 <blob> 0\t<path>": a tag, the mode, the blob id, the merge stage and the path.
		meta, file, ok := strings.Cut(entry, "\t")
		fields := strings.Fields(meta)
		if !ok || len(fields) != 4 {
			return nil, fmt.Errorf("git ls-files --stage listed %q", entry)
		}
		if !mise.MatchSources(globs, file) {
			continue
		}
		matched = append(matched, file)
		tag, mode, blob, stage := fields[0], fields[1], fields[2], fields[3]
		switch {
		case stage != "0":
			return nil, fmt.Errorf("%s is mid-merge", file)
		case mode == "160000":
			return nil, fmt.Errorf("%s is a submodule, whose work tree the index does not describe", file)
		case tag == "H" && !differs[file]:
			inputs = append(inputs, input{file, "tracked " + mode + " " + blob})
		default:
			id, err := hashFile(root, file)
			if err != nil {
				return nil, err
			}
			if id != "" {
				inputs = append(inputs, input{file, "tracked " + id})
			}
		}
	}
	for _, file := range splitNul(untracked) {
		if !mise.MatchSources(globs, file) {
			continue
		}
		matched = append(matched, file)
		id, err := hashFile(root, file)
		if err != nil {
			return nil, err
		}
		if id != "" {
			inputs = append(inputs, input{file, "untracked " + id})
		}
	}
	for _, glob := range globs {
		if !strings.HasPrefix(glob, "!") && !slices.ContainsFunc(matched, func(file string) bool {
			return mise.MatchSources([]string{glob}, file)
		}) {
			return nil, fmt.Errorf("source %s matches no file", glob)
		}
	}
	slices.SortFunc(inputs, func(a, b input) int { return strings.Compare(a.path, b.path) })
	return inputs, nil
}

// listBaseInputs returns the files globs match in the commit where HEAD left base, by the ids that commit's tree
// gives them.
func listBaseInputs(root, base string, globs []string) ([]input, error) {
	commit, err := git.ResolveMergeBase(root, base)
	if err != nil {
		return nil, err
	}
	tree, err := git.RunRaw(root, nil, "ls-tree", "-r", "-z", commit)
	if err != nil {
		return nil, err
	}
	var inputs []input
	for _, entry := range splitNul(tree) {
		// "100644 blob <id>\t<path>"
		meta, file, ok := strings.Cut(entry, "\t")
		fields := strings.Fields(meta)
		if !ok || len(fields) != 3 {
			return nil, fmt.Errorf("git ls-tree listed %q", entry)
		}
		if mise.MatchSources(globs, file) {
			inputs = append(inputs, input{file, fields[0] + " " + fields[2]})
		}
	}
	return inputs, nil
}

// hashFile returns a work tree file's mode and blob id as git would stage it, or "" when it is gone. A folder where a
// file should be, such as a nested repository, is an error.
func hashFile(root, file string) (string, error) {
	path := filepath.Join(root, filepath.FromSlash(file))
	info, err := os.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	var mode string
	var data []byte
	switch {
	case info.Mode()&fs.ModeSymlink != 0:
		target, err := os.Readlink(path)
		if err != nil {
			return "", err
		}
		mode, data = "120000", []byte(target)
	case info.Mode().IsRegular():
		if data, err = os.ReadFile(path); err != nil {
			return "", err
		}
		mode = "100644"
		if info.Mode()&0o111 != 0 {
			mode = "100755"
		}
	default:
		return "", fmt.Errorf("%s is neither a file nor a link", file)
	}
	// SHA-1 as git ids a blob, so a file has one id whether the index or the disk gives it.
	h := sha1.New()
	_, _ = fmt.Fprintf(h, "blob %d\x00", len(data))
	_, _ = h.Write(data)
	return mode + " " + hex.EncodeToString(h.Sum(nil)), nil
}

// selectEnv returns the keyed variables of the environment, sorted, each value with the repository's folder written
// as rootWord.
func (j Job) selectEnv() []string {
	var keyed []string
	for _, entry := range j.Env {
		name, value, _ := strings.Cut(entry, "=")
		if slices.Contains(unkeyedNames, name) {
			continue
		}
		if slices.Contains(keyedNames, name) || slices.ContainsFunc(keyedPrefixes, func(prefix string) bool {
			return strings.HasPrefix(name, prefix)
		}) {
			keyed = append(keyed, name+"="+j.replaceRoot([]string{value})[0])
		}
	}
	slices.Sort(keyed)
	return keyed
}

// replaceRoot returns words with the repository's folder, as given and with its links resolved, written as rootWord.
func (j Job) replaceRoot(words []string) []string {
	replaced := make([]string, len(words))
	real := mise.ResolvePath(j.Root)
	for i, word := range words {
		word = strings.ReplaceAll(word, real, rootWord)
		replaced[i] = strings.ReplaceAll(word, j.Root, rootWord)
	}
	return replaced
}

// hashExecutable returns the SHA-256 of reuse's own executable, which go run builds alike from the same code, so a
// change to how reuse keys a run keys every run anew.
func hashExecutable() (string, error) {
	self, err := os.Executable()
	if err != nil {
		return "", err
	}
	data, err := os.ReadFile(self)
	if err != nil {
		return "", err
	}
	h := sha256.Sum256(data)
	return hex.EncodeToString(h[:]), nil
}

// readXcodeVersion returns the build of the Xcode that xcodebuild and swift run from, which no pin in mise.toml
// holds: its version.plist, beside the Developer folder DEVELOPER_DIR names or xcode-select chose.
func readXcodeVersion(env []string) (string, error) {
	developer := ""
	for _, entry := range env {
		if value, ok := strings.CutPrefix(entry, "DEVELOPER_DIR="); ok {
			developer = value
		}
	}
	if developer == "" {
		chosen, err := os.Readlink("/var/db/xcode_select_link")
		if err != nil {
			return "", fmt.Errorf("finding the chosen Xcode: %w", err)
		}
		developer = chosen
	}
	data, err := os.ReadFile(filepath.Join(developer, "..", "version.plist"))
	if err != nil {
		return "", fmt.Errorf("reading Xcode's version: %w", err)
	}
	h := sha256.Sum256(data)
	return hex.EncodeToString(h[:]), nil
}

func splitNul(out []byte) []string {
	var parts []string
	for part := range bytes.SplitSeq(out, []byte{0}) {
		if len(part) > 0 {
			parts = append(parts, string(part))
		}
	}
	return parts
}
