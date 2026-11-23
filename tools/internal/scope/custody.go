package scope

import (
	"path"
	"slices"
	"strings"
)

// Custody lists the repository's paths whose change the security engineer reviews before it merges (proposal 0028):
// a folder, ending in "/", for every file under it, or one file. They are the packages that may reveal content, a
// secret or a push identifier; the types, logging and process hardening that hold custody; the recorder and its
// scrubber; the analyzers and walks that enforce custody; and the lockfiles no check verifies, Gradle's verification
// metadata and mise's (a go.sum is checked against Go's checksum database). A file named for erasure counts
// wherever it is (CustodyFile).
var Custody = slices.Concat(folders(ContentPath), folders(SecretReaders), folders(IdentifierReaders), []string{
	"shared/sensitive/", "shared/logging/", "server/harden/", "server/sentry/", "core/replay/",
	"tools/analyzers/sensitive/", "tools/analyzers/content/", "tools/analyzers/logging/", "tools/analyzers/nodisk/",
	"tools/internal/given/", "tools/internal/privacy/", "tools/sensitivity/",
	"android/gradle/verification-metadata.xml", "mise.lock",
})

// erasure are the words a file's name holds when it deletes a user's data: an account's or a chat's erasure, a
// forgotten source.
var erasure = []string{"erase", "forget"}

// CustodyFile reports whether file, a path from the repository's root, is one Custody lists or lies under, or one
// whose name holds an erasure word.
func CustodyFile(file string) bool {
	name := strings.ToLower(path.Base(file))
	return slices.ContainsFunc(erasure, func(w string) bool { return strings.Contains(name, w) }) ||
		slices.ContainsFunc(Custody, func(p string) bool {
			return file == p || (strings.HasSuffix(p, "/") && strings.HasPrefix(file, p))
		})
}

// folders are pkgPaths, packages of ours, as Custody's folders.
func folders(pkgPaths []string) []string {
	out := make([]string, 0, len(pkgPaths))
	for _, p := range pkgPaths {
		out = append(out, Short(p)+"/")
	}
	return out
}
