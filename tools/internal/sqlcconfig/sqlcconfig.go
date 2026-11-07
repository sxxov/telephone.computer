// Package sqlcconfig reads sqlc.yaml, which types Go from each database's SQL (RFC §8.2), for the arch tests that hold
// the databases to it: each entry's schema, its queries and the columns it overrides to an enum's Go type.
package sqlcconfig

import (
	"errors"

	"gopkg.in/yaml.v3"
)

// Entry is one entry of sqlc.yaml's sql list.
type Entry struct {
	// Schema and Queries are the paths the entry reads its schema and its queries from, relative to the repository's
	// root: each a file or a folder.
	Schema, Queries []string
	// Overrides maps each column the entry overrides, as table.column, to the Go type it generates the column as: its
	// import path, a dot and its name.
	Overrides map[string]string
}

// Parse returns config's entries, in order. config is a sqlc.yaml, whose anchors and aliases it follows.
func Parse(config []byte) ([]Entry, error) {
	var c struct {
		SQL []struct {
			Schema  paths `yaml:"schema"`
			Queries paths `yaml:"queries"`
			Gen     struct {
				Go struct {
					Overrides []struct {
						Column string `yaml:"column"`
						GoType goType `yaml:"go_type"`
					} `yaml:"overrides"`
				} `yaml:"go"`
			} `yaml:"gen"`
		} `yaml:"sql"`
	}
	if err := yaml.Unmarshal(config, &c); err != nil {
		return nil, err
	}
	entries := make([]Entry, len(c.SQL))
	for i, e := range c.SQL {
		entries[i] = Entry{Schema: e.Schema, Queries: e.Queries, Overrides: map[string]string{}}
		for _, o := range e.Gen.Go.Overrides {
			entries[i].Overrides[o.Column] = string(o.GoType)
		}
	}
	return entries, nil
}

// paths is a path, or a list of them, as sqlc takes either.
type paths []string

func (p *paths) UnmarshalYAML(value *yaml.Node) error {
	if value.Kind == yaml.ScalarNode {
		*p = []string{value.Value}
		return nil
	}
	return value.Decode((*[]string)(p))
}

// goType is an override's Go type, which sqlc takes as "import/path.Type" or as {import, type}.
type goType string

func (g *goType) UnmarshalYAML(value *yaml.Node) error {
	if value.Kind == yaml.ScalarNode {
		*g = goType(value.Value)
		return nil
	}
	var t struct{ Import, Type string }
	if err := value.Decode(&t); err != nil {
		return err
	}
	if t.Import == "" || t.Type == "" {
		return errors.New("a go_type needs its import and its type")
	}
	*g = goType(t.Import + "." + t.Type)
	return nil
}
