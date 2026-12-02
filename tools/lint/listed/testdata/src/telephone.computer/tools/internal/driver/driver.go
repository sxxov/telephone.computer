// Package driver stands in for tools/internal/driver, whose Run loads the packages under dir through go list.
package driver

func Run(dir string, env []string, analyzers []any, patterns ...string) ([]any, error) {
	return nil, nil
}
