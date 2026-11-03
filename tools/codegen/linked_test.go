package main

import (
	"strings"
	"testing"
)

// go-linked writes one package that imports every package it is run over, under their tree's all/.
func TestLinkedImportsEveryPackage(t *testing.T) {
	t.Parallel()
	gen := pluginOf(t, "t.v1", `message_type { name: "M" }`, nil)
	if err := goLinked(gen, generated(gen), "x/gen"); err != nil {
		t.Fatal(err)
	}
	files := gen.Response().GetFile()
	if len(files) != 1 || files[0].GetName() != "t/all/all.codegen.go" {
		t.Fatalf("wrote %v; want t/all/all.codegen.go", files)
	}
	for _, want := range []string{"package all", `_ "t/v1"`, "DO NOT EDIT"} {
		if !strings.Contains(files[0].GetContent(), want) {
			t.Errorf("want %q in\n%s", want, files[0].GetContent())
		}
	}
	if err := goLinked(gen, generated(gen), ""); err == nil {
		t.Error("go-linked ran without go_package_prefix")
	}
}
