package mise_test

import (
	"maps"
	"slices"
	"testing"

	"telephone.computer/tools/internal/mise"
)

func TestParse(t *testing.T) {
	src := `[tools]
go = "1.27.1"

[tasks.check]
depends = ["check:*"]

[tasks."check:fmt"] # a comment
description = "Format"
run = "go fmt"

[tasks]
inline = "echo"

[settings]
run = "not a task's"
`
	file := mise.Parse([]byte(src))
	if names := slices.Sorted(maps.Keys(file.Tasks)); !slices.Equal(names, []string{"check", "check:fmt"}) {
		t.Fatalf("tasks %v; want check and check:fmt", names)
	}
	if got := file.Tasks["check"]; got.Line != 4 || got.Fields["depends"] != `["check:*"]` {
		t.Errorf("check = %+v", got)
	}
	if got := file.Tasks["check:fmt"]; got.Line != 7 || got.Fields["run"] != `"go fmt"` || len(got.Fields) != 2 {
		t.Errorf("check:fmt = %+v", got)
	}
	if !slices.Equal(file.TasksTables, []int{11}) {
		t.Errorf("[tasks] tables at %v; want line 11", file.TasksTables)
	}
}
