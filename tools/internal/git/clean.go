package git

import "fmt"

// CheckClean is the gate's check that the steps before it left the tree as committed: a file a check writes or changes
// (a go.work.sum the go command completed, generated code, a format fix) belongs in the commit. Ignored files, such as
// build caches, do not count.
func CheckClean(tree string) error {
	status, err := RunOutput(tree, "status", "--porcelain", "--untracked-files=all")
	if err != nil {
		return err
	}
	if status != "" {
		return fmt.Errorf("the steps changed the tree; commit what they wrote:\n%s", status)
	}
	return nil
}

func ReadCleanCommit(tree string) (string, error) {
	if err := CheckClean(tree); err != nil {
		return "", err
	}
	return RunOutput(tree, "rev-parse", "HEAD")
}
