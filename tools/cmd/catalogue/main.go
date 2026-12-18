// Command catalogue runs both iOS L3 checks in one Xcode invocation so snapshots and the audit see the same build.
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"telephone.computer/tools/internal/catalogue"
	"telephone.computer/tools/internal/command"
)

const derivedData = ".build/ios-catalogue"

func main() {
	changed := flag.Bool("changed", false, "test only the catalogue pages the diff against main touches")
	simulator := flag.String("simulator", "", "the device model for the heavy slot's Simulator")
	flag.Parse()
	if flag.NArg() != 0 {
		fmt.Fprintln(os.Stderr, "unexpected catalogue arguments:", flag.Args())
		os.Exit(2)
	}

	root, err := os.Getwd()
	if err == nil {
		spec := command.Spec{Dir: root, Stdout: os.Stdout, Stderr: os.Stderr}
		err = runCatalogue(context.Background(), spec, *simulator, *changed)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func runCatalogue(ctx context.Context, spec command.Spec, simulator string, changed bool) error {
	var selection catalogue.Selection
	if changed {
		files, mainScreenList, err := listChanges(spec.Dir)
		if err != nil {
			return err
		}
		selection, err = catalogue.SelectPages(spec.Dir, files, mainScreenList)
		var message string
		var skip bool
		switch {
		case err != nil:
			message = fmt.Sprintf("iOS L3 runs the full catalogue because page selection failed: %v", err)
		case selection.Unmapped != "":
			message = fmt.Sprintf("iOS L3 runs the full catalogue because %s has no page mapping.", selection.Unmapped)
		case len(selection.Pages) == 0:
			message = "iOS L3 found no catalogue pages to test."
			skip = true
		default:
			message = fmt.Sprintf("iOS L3 snapshots and audits %s.", strings.Join(selection.Pages, ", "))
		}
		if _, err := fmt.Fprintln(spec.Stdout, message); err != nil || skip {
			return err
		}
	}

	findings := filepath.Join(spec.Dir, derivedData, "audit")
	if err := os.RemoveAll(findings); err != nil {
		return err
	}
	spec.Env = append(spec.Env, "TEST_RUNNER_AUDIT_FINDINGS="+findings)
	judge := []string{"run", "./tools/cmd/accessibility"}
	if len(selection.Pages) != 0 {
		names := strings.Join(selection.Pages, ",")
		spec.Env = append(spec.Env, "TEST_RUNNER_SNAPSHOT_PAGES="+names, "TEST_RUNNER_AUDIT_PAGES="+names)
		judge = append(judge, "-pages", names)
	}

	if err := command.Run(ctx, spec, "xcodegen", "generate", "--quiet", "--spec", "ios/catalogue.yml",
		"--use-cache", "--cache-path", derivedData+"/xcodegen.cache"); err != nil {
		return err
	}
	build := []string{"run", "./tools/cmd/heavy", "-simulator", simulator, "xcodebuild", "test", "-quiet",
		"-project", "ios/Catalogue.xcodeproj", "-scheme", "Catalogue", "-derivedDataPath", derivedData,
		"-parallel-testing-enabled", "YES", "-parallel-testing-worker-count", "2"}
	if err := command.Run(ctx, spec, "go", build...); err != nil {
		return err
	}
	return command.Run(ctx, spec, "go", judge...)
}
