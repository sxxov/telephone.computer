package scope

import (
	"fmt"
	"os"
	"strings"
)

// TreeFolders are the folders at the root of the tree Lint was read from, hidden ones aside: the first name of every
// path of ours.
var TreeFolders = listTreeFolders()

// listTreeFolders returns TreeFolders, and panics when it cannot read them, as a rule that knew no folder of ours
// would pass every path by.
func listTreeFolders() []string {
	entries, err := os.ReadDir(lintRoot)
	if err != nil {
		panic(fmt.Sprintf("%s: the folders beside it: %v", LintName, err))
	}
	var folders []string
	for _, e := range entries {
		if e.IsDir() && !strings.HasPrefix(e.Name(), ".") {
			folders = append(folders, e.Name())
		}
	}
	return folders
}
