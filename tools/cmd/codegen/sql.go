package main

import (
	"fmt"
	"path"
	"strings"

	"google.golang.org/protobuf/compiler/protogen"
)

// generateSQLChecks writes enums.sql beside each schema directory's Go types: for every enum, the CHECK that a column
// holding it carries, listing each case's stored name. The tag inside the CHECK names the enum, so
// tools/lint/migrations can compare every tagged column with the enum.
func generateSQLChecks(gen *protogen.Plugin, files []*protogen.File) error {
	byDir, order := map[string]*strings.Builder{}, []string{}
	for _, f := range files {
		dir := path.Dir(f.Desc.Path())
		for _, e := range listStoredEnums(f) {
			b := byDir[dir]
			if b == nil {
				b = &strings.Builder{}
				fmt.Fprintf(b, "%s\n-- The CHECK for a column holding each enum of %s. A migration that adds the column copies\n"+
					"-- the line and replaces <column>; tools/lint/migrations compares every tagged column with the enum.\n",
					formatHeader("--"), f.Desc.Package())
				byDir[dir], order = b, append(order, dir)
			}
			values := []string{}
			for _, v := range listCases(e) {
				values = append(values, "'"+formatStoredName(e, v)+"'")
			}
			fmt.Fprintf(b, "\n-- %s\nCHECK (<column> IN (%s) /* enum %s */)\n", e.Desc.FullName(), strings.Join(values, ", "),
				e.Desc.FullName())
		}
	}
	for _, dir := range order {
		writeFile(gen, dir+"/enums.sql", byDir[dir].String())
	}
	return nil
}
