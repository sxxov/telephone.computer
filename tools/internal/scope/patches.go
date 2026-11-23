package scope

import (
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// Where the patches we carry to upstream modules live, and their copies (RFC 5.3), slash-separated from the
// repository's root. Each is a folder per module, named by its module path: <Patches>/<module>/NNNN-<slug>.patch, the
// pull request's text then its diff, and <PatchesApplied>/<module>/, upstream's module with those patches applied,
// which tools/generate writes and check:gen holds to upstream and the patches. The patches are the code of ours there,
// read in review; no lint or analyzer reads upstream's code.
const (
	Patches        = "third_party/patches"
	PatchesApplied = "third_party/gen"
)

// CarriedPatches returns the patch files under root's Patches folder, in order: each slash-separated from the folder,
// so its folder is its module's path. A missing folder carries none.
func CarriedPatches(root string) ([]string, error) {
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
