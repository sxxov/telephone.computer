// Package instrument reads what Android's am instrument says of a run of a test APK on a device: which runner a
// package's instrumentation names, and whether the run passed. am exits 0 whatever its tests did, so its report is
// all a verdict rests on. Each tool that runs a test APK reads its run here.
package instrument

import (
	"fmt"
	"strings"
)

// The lines of am instrument -r's report the verdict reads. Each test reports statusCode's started, then running for
// each report while it runs (Macrobenchmark, for one, names each file it writes in one), then its end: passed, or
// another code for a failure, an error, an ignored test or a failed assumption. The run ends with runCode's finished:
// the runner itself finished, whatever its tests did. A crash or a refused run says crashed instead. am exits 0 in
// every case, a command it refuses included, so the report is all a run's verdict rests on.
const (
	statusCode = "INSTRUMENTATION_STATUS_CODE: "
	runCode    = "INSTRUMENTATION_CODE: "
	started    = "1"
	running    = "2"
	passed     = "0"
	finished   = "-1"
)

// crashed are the lines a run that did not finish reports in place of, or before, its runCode.
var crashed = []string{"INSTRUMENTATION_FAILED:", "INSTRUMENTATION_ABORTED:", "INSTRUMENTATION_RESULT: shortMsg="}

// FindFailure returns why the run whose am instrument -r report is report failed, or "" when it passed: it ran at
// least one test, every test it started passed, and the runner finished. A test that is ignored or whose
// assumption fails did not pass: a run proves every step it holds, or it says it proved nothing.
func FindFailure(report string) string {
	var starts, passes int
	code := ""
	for _, line := range strings.Split(report, "\n") {
		line = strings.TrimRight(line, "\r")
		for _, c := range crashed {
			if strings.HasPrefix(line, c) {
				return "the tests did not finish: " + line
			}
		}
		if status, ok := strings.CutPrefix(line, statusCode); ok {
			switch status {
			case started:
				starts++
			case running:
			case passed:
				passes++
			default:
				return "a test ended " + status + ", not " + passed + ": its report says why"
			}
		}
		if c, ok := strings.CutPrefix(line, runCode); ok {
			code = c
		}
	}
	switch {
	case code == "":
		return "the report ends without " + strings.TrimSpace(runCode) + ", so it did not finish"
	case code != finished:
		return "the runner ended " + code + ", not " + finished
	case starts == 0:
		return "the run ran no test"
	case passes != starts:
		return fmt.Sprintf("the run started %d tests, and %d passed", starts, passes)
	}
	return ""
}

// FindRunner returns the instrumentation pm list instrumentation lists for the package id, as am instrument
// names it, id/runner, or why there is not one alone. am instrument takes no package alone (Android 16 refuses it).
func FindRunner(listed, id string) (string, string) {
	var found []string
	for _, line := range strings.Split(listed, "\n") {
		component, ok := strings.CutPrefix(strings.TrimSpace(line), "instrumentation:"+id+"/")
		if ok {
			runner, _, _ := strings.Cut(component, " ")
			found = append(found, id+"/"+runner)
		}
	}
	if len(found) != 1 {
		return "", fmt.Sprintf("the device lists %d instrumentations of %s, not one: %q", len(found), id, found)
	}
	return found[0], ""
}
