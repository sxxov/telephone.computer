package upgrade_test

import (
	"errors"
	"flag"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"

	"telephone.computer/core/harness/launch"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/harness/recordings"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/shared/digest"
)

// upgradeFolder holds a network's fixtures, each in a folder named by its pins: the module and version that the build
// which wrote it differs by from the bump after it, such as mautrix-go-v0.33.0 or whatsmeow-<revision>, so two
// fixtures never share a name (proposal 0057).
const upgradeFolder = "upgrade"

// A fixture's folder holds the phone's data directory under storedFolder, and beside it the two goldens: what the
// core's API answered over a copy of it, and what the network's own stores read back from that copy once it closed.
const (
	storedFolder  = "data"
	apiGolden     = "api.golden"
	networkGolden = "network.golden"
)

// digestShown is how many hex digits of a stored value's digest a golden shows: enough that two values of one fixture
// never share them.
const digestShown = 12

// storedFiles are the files of a phone's data directory that outlive the core's process, as Start lays them out.
var storedFiles = []string{"core.sqlite", filepath.Join("networks", "whatsapp.sqlite")}

var writeFixture = flag.String("write-fixture", "", "write the fixture "+upgradeFolder+"/<pins> from the pins this "+
	"checkout builds, its data directory and its goldens together; a fixture of that name already written is refused")

// A phone keeps every chat, message, read position, disappearing timer and login when the app updates over the data
// an older build of the core stored. Each fixture is a data directory written at older pins by replaying reviewed
// recordings, with goldens of what that build answered over it. A core at the current pins starts over a copy, which
// runs the migrations of core.sqlite and of every store in the network's file, and must answer each line its API's
// golden lists; once it closes, bridgev2's, mautrix-whatsapp's and whatsmeow's own stores must read back each line of
// the network's. Each upgraded file must also hold the schema a new install's does, so a migration that never ran
// fails here even when no row shows it. Before a bump that may move a store or its JSON, write a fixture at the
// current pins with -write-fixture, in a checkout of main before the bump, and commit it; the bump then runs against
// it, and against every fixture before it, since a phone may skip versions.
func TestAnUpdatedCoreReadsBackEveryRowAnOlderBuildStored(t *testing.T) {
	if *writeFixture != "" {
		folder := findFixtureFolder(t, *writeFixture)
		switch _, err := os.Stat(folder); {
		case err == nil:
			t.Fatalf("%s holds a fixture already, the record of what an older build wrote: written again at these pins, "+
				"it would record these instead, so deleting one is a step by hand", folder)
		case !errors.Is(err, fs.ErrNotExist):
			t.Fatal(err)
		}
		writeFixtureFolder(t, folder)
		return
	}
	t.Parallel()
	folders, err := filepath.Glob(findFixtureFolder(t, "*"))
	if err != nil {
		t.Fatal(err)
	}
	if len(folders) == 0 {
		t.Fatalf("no fixture matches %s: write one with -write-fixture", findFixtureFolder(t, "*"))
	}
	for _, folder := range folders {
		t.Run(filepath.Base(folder), func(t *testing.T) {
			t.Parallel()
			checkFixture(t, folder)
		})
	}
}

// The fixture writer is run only before a bump, so this runs it at every commit: a data directory it writes at the
// current pins reads back at the same pins, as each golden lists it, and keeps a new install's schema.
func TestAFixtureWrittenAtTheCurrentPinsReadsBack(t *testing.T) {
	t.Parallel()
	folder := t.TempDir()
	writeFixtureFolder(t, folder)
	checkFixture(t, folder)
}

// findFixtureFolder is where the fixture of the pins name names sits. A fixture is output made from the WhatsApp
// network's reviewed recordings, so it sits in that network's testdata, where the review's sweep holds each of its
// files to the security engineer's stamp; and in a folder of fixtures, since each folder at the top of a network's
// testdata is a case.
func findFixtureFolder(t *testing.T, name string) string {
	return filepath.Join(recordings.JoinTestdata(recordings.FindRoot(t), "whatsapp"), upgradeFolder, name)
}

// checkFixture starts a core at the current pins over a copy of the fixture's data directory, never the fixture
// itself, which a migration would rewrite, and fails t for each golden line it does not read back and for each way its
// files' schemas differ from a new install's.
func checkFixture(t *testing.T, folder string) {
	data := copyStoredFiles(t, filepath.Join(folder, storedFolder))
	api, network := readStoredRows(t, data)
	checkReadBack(t, filepath.Join(folder, apiGolden), api)
	checkReadBack(t, filepath.Join(folder, networkGolden), network)
	fresh := startNewInstall(t)
	for _, name := range storedFiles {
		checkSameSchema(t, name, filepath.Join(data, name), filepath.Join(fresh, name))
	}
}

// readStoredRows starts a core over the data directory as the app starts one after an update, Start and no
// Foreground, so it connects nothing: a player of WhatsApp's servers answers a device it did not link itself as one
// its phone removed, and whatsmeow would delete it. The player is offline besides, so a connection cannot happen. It
// returns the lines of what the core's API answers, then, once the core has closed, of what the network's stores read
// back from its file.
func readStoredRows(t *testing.T, data string) (api, network []string) {
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		server.SetOffline(true)
		c := launch.StartCore(t, whatsapp.New(), server, data)
		defer func() {
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		synctest.Wait()
		api = describeAPI(t, c.Services)
	})
	return api, describeNetworkFile(t, filepath.Join(data, storedFiles[1]))
}

// startNewInstall starts and closes a core over an empty data directory, which every store in it creates at the
// current pins, and returns the directory.
func startNewInstall(t *testing.T) string {
	data := t.TempDir()
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		server.SetOffline(true)
		c := launch.StartCore(t, whatsapp.New(), server, data)
		synctest.Wait()
		if err := c.Close(); err != nil {
			t.Fatal(err)
		}
	})
	return data
}

// checkReadBack fails t for each line of the golden that got does not hold. A line got holds beyond the golden's is
// something the newer code reads that the older did not, which loses nothing. Beside each missing line it gives what
// got holds under the same path, so a value read back differently shows as itself.
func checkReadBack(t *testing.T, golden string, got []string) {
	want, err := os.ReadFile(golden)
	if err != nil {
		t.Fatal(err)
	}
	read := map[string]bool{}
	byPath := map[string][]string{}
	for _, line := range got {
		read[line] = true
		path, _, _ := strings.Cut(line, " = ")
		byPath[path] = append(byPath[path], line)
	}
	for _, line := range strings.Split(strings.TrimSuffix(string(want), "\n"), "\n") {
		if read[line] {
			continue
		}
		path, _, _ := strings.Cut(line, " = ")
		t.Errorf("%s: %q was not read back; read under its path: %q", filepath.Base(golden), line, byPath[path])
	}
}

// copyStoredFiles copies the stored files under from into a new temporary data directory and returns it.
func copyStoredFiles(t *testing.T, from string) string {
	data := t.TempDir()
	for _, name := range storedFiles {
		copyFile(t, filepath.Join(from, name), filepath.Join(data, name))
	}
	return data
}

// copyFile copies the file from to to, making to's folder. A SQLite file that left a write-ahead log beside it holds
// only part of its rows, so from must have none.
func copyFile(t *testing.T, from, to string) {
	for _, suffix := range []string{"-wal", "-journal"} {
		if _, err := os.Stat(from + suffix); err == nil {
			t.Fatalf("%s has a %s beside it: its rows are not all in it", from, suffix)
		}
	}
	content, err := os.ReadFile(from)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(to, content, 0o644); err != nil {
		t.Fatal(err)
	}
}

// formatDigest shows a stored text as the start of its SHA-256 digest, so a golden says whether a value read back
// unchanged without holding what a chat says or whom it is with.
func formatDigest(stored string) string {
	if stored == "" {
		return `""`
	}
	return "#" + digest.Sum(digest.StoredValue, stored)[:digestShown]
}

// sortKeys returns m's keys in order, so a line per key comes out the same each run.
func sortKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for key := range m {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	return keys
}
