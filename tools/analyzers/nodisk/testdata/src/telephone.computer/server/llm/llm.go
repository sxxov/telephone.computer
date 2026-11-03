package llm

import "os"

// Record writes from the gateway, which is the content path too.
func Record(data []byte) error {
	return os.WriteFile("request.json", data, 0o600) // want `os.WriteFile writes to disk`
}
