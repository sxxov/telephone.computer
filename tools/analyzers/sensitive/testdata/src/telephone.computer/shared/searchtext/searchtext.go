// Package searchtext stands in for shared/searchtext: a plan of a typed query, whose terms are the query's words.
package searchtext

type Plan struct {
	Match, Any string
	Confirm    []string
}

func ParseQuery(query string) Plan { return Plan{Match: query, Any: query} }
