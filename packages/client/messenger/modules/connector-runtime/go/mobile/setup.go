package mobile

import "errors"

// The setup checklist (C131, target §10) as the app reads and reports it.

var errSetupUnavailable = errors.New("setup checklist unavailable")

func (runtime *Runtime) nativeReadSetupStatus(readSetupStatusRequest) (setupStatus, error) {
	return setupStatus{}, errSetupUnavailable
}

func (runtime *Runtime) nativeReportSetupFact(reportSetupFactRequest) (setupStatus, error) {
	return setupStatus{}, errSetupUnavailable
}
