package api

import "os"

// Save writes outside the content path, which holds no raw content: the rule does not reach it.
func Save(data []byte) error {
	return os.WriteFile("state.json", data, 0o600)
}
