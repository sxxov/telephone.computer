//go:build recorder

package mobile

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"go.mau.fi/whatsmeow/types"
)

// excluded stands in for tmutil (which takes seconds to add an exclusion)
// and lists the directories the driver asked to exclude.
type excluded []string

func (e *excluded) exclude(dir string) error {
	*e = append(*e, dir)
	return nil
}

// The companion's session may not sit in a checkout, where git could pick it
// up: the driver refuses a directory below .git (a checkout's directory or a
// worktree's file), also through a symbolic link, before it creates anything.
func TestTheRecorderRefusesADirectoryInsideACheckout(t *testing.T) {
	var asked excluded
	defer func() {
		if len(asked) != 0 {
			t.Errorf("a refused run asked to exclude %v", asked)
		}
	}()
	for name, mark := range map[string]func(string) error{
		"checkout": func(path string) error { return os.Mkdir(path, 0o700) },
		"worktree": func(path string) error { return os.WriteFile(path, []byte("gitdir: elsewhere\n"), 0o600) },
	} {
		t.Run(name, func(t *testing.T) {
			repository := t.TempDir()
			if err := mark(filepath.Join(repository, ".git")); err != nil {
				t.Fatal(err)
			}
			// The link leads into the checkout below its root, so only the
			// resolved path passes the .git.
			sub := filepath.Join(repository, "sub")
			if err := os.Mkdir(sub, 0o700); err != nil {
				t.Fatal(err)
			}
			link := filepath.Join(t.TempDir(), "link")
			if err := os.Symlink(sub, link); err != nil {
				t.Fatal(err)
			}
			for _, dir := range []string{filepath.Join(repository, "nested", "companion"), filepath.Join(link, "companion")} {
				err := RunRecorder(dir, "", asked.exclude, strings.NewReader("close\n"), io.Discard)
				if err != errInsideCheckout {
					t.Errorf("RunRecorder(%s) = %v, want the checkout refusal", dir, err)
				}
			}
			for _, made := range []string{filepath.Join(repository, "nested"), filepath.Join(sub, "companion")} {
				if _, err := os.Stat(made); !os.IsNotExist(err) {
					t.Errorf("the refused run made %s: %v", made, err)
				}
			}
		})
	}
}

// A run opens the runtime armed on a private database kept out of Time
// Machine, runs the commands, reports a bad one and goes on, and closes,
// which ends the recording. What it prints names no chat, message or account.
func TestTheRecorderRunsOneRecordingPerRun(t *testing.T) {
	var asked excluded
	dir := filepath.Join(t.TempDir(), "companion")
	var out strings.Builder
	commands := "chats\ntimeline self\nreact 0 m0 x\npair\nnonsense\nclose\nchats\n"
	if err := RunRecorder(dir, filepath.Join(dir, "absent"), asked.exclude, strings.NewReader(commands), &out); err != nil {
		t.Fatalf("RunRecorder = %v\n%s", err, out.String())
	}
	printed := out.String()
	for _, want := range []string{
		"opened; linked: false", "  0 chats", "error: no self-chat in the last listing",
		"error: no such chat in the last listing", "error: no phone file", "error: unknown command or arguments", "closed",
	} {
		if !strings.Contains(printed, want) {
			t.Errorf("printed no %q:\n%s", want, printed)
		}
	}
	if strings.Count(printed, "> chats") != 1 {
		t.Errorf("a command after close ran:\n%s", printed)
	}
	info, err := os.Stat(filepath.Join(dir, "whatsapp.db"))
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("database = %v, %v; want a private file", info, err)
	}
	if len(asked) != 1 || asked[0] != dir {
		t.Errorf("excluded %v from backups, want %s", asked, dir)
	}
	readOnlyRecording(t, filepath.Join(dir, recorderDirectory))
}

// A run that cannot exclude its directory from backups stops before the
// session is written there.
func TestTheRecorderStopsWhenItCannotExcludeItsDirectory(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "companion")
	refuse := func(string) error { return errors.New("tmutil failed") }
	if err := RunRecorder(dir, "", refuse, strings.NewReader("close\n"), io.Discard); err == nil {
		t.Fatal("a run went on without its exclusion")
	}
	if _, err := os.Stat(filepath.Join(dir, "whatsapp.db")); !os.IsNotExist(err) {
		t.Errorf("the session's database was made: %v", err)
	}
}

// The self-chat is the direct chat with the account's own phone number or
// LID, in that account; no other chat is.
func TestTheRecorderFindsTheSelfChatByTheAccountsOwnJIDs(t *testing.T) {
	server := startFakeWhatsApp(t)
	runtime := openRecordingRuntime(t, t.TempDir(), false)
	defer runtime.Close()
	accountID := "60123456955"
	connectFakeWhatsApp(t, server, runtime, accountID)
	ownPN := types.NewJID(accountID, types.DefaultUserServer).String()
	ownLID := types.NewJID(accountID+"99", types.HiddenUserServer).String()
	driver := &recorderDriver{runtime: runtime}
	for _, chat := range []struct {
		account, conversation, kind string
		self                        bool
	}{
		{accountID, ownPN, "direct", true},
		{accountID, ownLID, "direct", true},
		{accountID, "60123456956@s.whatsapp.net", "direct", false},
		{accountID, ownPN, "group", false},
		{"60123456957", ownPN, "direct", false},
	} {
		summary := chatSummary{AccountID: chat.account, ConversationID: chat.conversation, Kind: chat.kind}
		if driver.isSelf(summary) != chat.self {
			t.Errorf("isSelf(%+v) = %t", chat, !chat.self)
		}
	}
}
