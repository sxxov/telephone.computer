// Package probe hands go list folders: outside its tests, as a tool does, it names them as it likes.
package probe

import "telephone.computer/tools/internal/driver"

func Analyze(dir string) error {
	_, err := driver.Run(dir, nil, nil, "./...")
	return err
}
