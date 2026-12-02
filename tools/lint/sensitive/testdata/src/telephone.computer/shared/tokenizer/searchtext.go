// Package tokenizer stands in for shared/tokenizer: a plan of a typed query, whose terms are the query's words.
package tokenizer

type Plan struct {
	Match, Any string
	Confirm    []string
}

func ParseQuery(query string) Plan { return Plan{Match: query, Any: query} }
