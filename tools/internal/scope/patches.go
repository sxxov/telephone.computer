package scope

import (
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// Where the patches we carry to upstream modules live, and their copies (RFC 5.3), slash-separated from the
// repository's root: lint.yml's places patches and patches-applied.
var (
	Patches        = readPlaceFile("patches")
	PatchesApplied = readPlaceFile("patches-applied")
)

// ListCarriedPatches returns the patch files under root's Patches folder, in order: each slash-separated from the
// folder, so its folder is its module's path. A missing folder carries none.
func ListCarriedPatches(root string) ([]string, error) {
	folder := filepath.Join(root, filepath.FromSlash(Patches))
	var patches []string
	err := filepath.WalkDir(folder, func(path string, entry fs.DirEntry, err error) error {
		switch {
		case err != nil:
			return err
		case entry.IsDir() || !strings.HasSuffix(entry.Name(), ".patch"):
			return nil
		}
		rel, err := filepath.Rel(folder, path)
		patches = append(patches, filepath.ToSlash(rel))
		return err
	})
	if os.IsNotExist(err) {
		return nil, nil
	}
	return patches, err
}
