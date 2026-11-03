package main

import "testing"

// check:analyzers runs the analysed rule; workspace's TestUnanalysed holds what it finds to marks.
func TestAnalysedIsSwitchedOn(t *testing.T) {
	t.Parallel()
	if check.Extra == nil {
		t.Fatal("check:analyzers does not run the analysed rule")
	}
}
