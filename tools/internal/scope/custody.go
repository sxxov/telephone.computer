package scope

import (
	"path"
	"slices"
	"strings"
)

// Custody lists the repository's paths whose change the security engineer reviews before it merges (proposal 0028),
// each a folder, for every file under it, or one file: the packages that may reveal content, a secret or a push
// identifier, and lint.yml's place custody. A file named for erasure counts wherever it is (IsCustodyFile).
var Custody = slices.Concat(listCustodyFolders(ContentPath), listCustodyFolders(SecretReaders), listCustodyFolders(IdentifierReaders),
	listPlace("custody"))

// erasure are the words a file's name holds when it deletes a user's data: an account's or a chat's erasure, a
// forgotten source.
var erasure = []string{"erase", "forget"}

// IsCustodyFile reports whether file, a path from the repository's root, is one Custody lists or lies under, or one
// whose name holds an erasure word.
func IsCustodyFile(file string) bool {
	name := strings.ToLower(path.Base(file))
	return slices.ContainsFunc(erasure, func(w string) bool { return strings.Contains(name, w) }) ||
		slices.ContainsFunc(Custody, func(p string) bool { return file == p || strings.HasPrefix(file, p+"/") })
}

// listCustodyFolders returns pkgPaths, packages of ours, as Custody's listFolders.
func listCustodyFolders(pkgPaths []string) []string {
	out := make([]string, 0, len(pkgPaths))
	for _, p := range pkgPaths {
		out = append(out, ShortenPath(p))
	}
	return out
}
