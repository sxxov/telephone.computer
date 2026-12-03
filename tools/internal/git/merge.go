package git

// ResolveMergeBase gives checks the shared history of HEAD and base in dir's repository.
func ResolveMergeBase(dir, base string) (string, error) {
	return RunOutput(dir, "merge-base", "HEAD", base)
}
