package llm

import "io"

type foreignResult struct{ err error }
type convertedResult struct{ err error }
type assignedResult struct{ err error }

func convertedField() error {
	result := convertedResult(foreignResult{err: io.EOF})
	return result.err // want `returns an error made outside`
}

func assignedField() error {
	var result assignedResult
	result = struct{ err error }{err: io.EOF}
	return result.err // want `returns an error made outside`
}
