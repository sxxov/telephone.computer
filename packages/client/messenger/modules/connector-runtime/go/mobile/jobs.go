package mobile

import (
	"errors"

	"telephone.computer/connector-runtime/localmatrix"
	devicesync "telephone.computer/connector-runtime/sync"
)

// The jobs the app asks the sync service to stream (native/jobs.ts): a
// suggest job's target, or a refine job's target and draft. The draft stays
// on the device and in the job's worker.

// targetJobService is the running sync service of this handle, or nil.
func (runtime *Runtime) targetJobService(network, connectionID, generation string) (*devicesync.Service, error) {
	if network != runtime.network || connectionID != runtime.connectionID ||
		generation != runtime.generation || runtime.readsClosed.Load() {
		return nil, errors.New("stale or foreign local connector handle")
	}
	runtime.syncMu.Lock()
	defer runtime.syncMu.Unlock()
	return runtime.syncService, nil
}

func jobStreamResponse(stream devicesync.JobStream) jobStreamState {
	response := jobStreamState{State: stream.State}
	if stream.Code != "" {
		code := stream.Code
		response.Code = &code
	}
	if stream.Refined != nil {
		response.Refined = &refinedDraft{DraftRevision: stream.Refined.DraftRevision, Text: stream.Refined.Text}
	}
	return response
}

// stoppedJob is a job asked for while the sync service is not running.
func stoppedJob() jobStreamState {
	code := "stopped"
	return jobStreamState{State: "failed", Code: &code}
}

func (runtime *Runtime) nativeStreamJob(request streamJobRequest) (jobStreamState, error) {
	service, err := runtime.targetJobService(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return jobStreamState{}, err
	}
	if service == nil {
		return stoppedJob(), nil
	}
	job := devicesync.TargetJob{
		JobID: request.JobID, Kind: request.Kind, TargetMessageID: request.TargetMessageID,
		Chat: localmatrix.ChatScope{Network: request.Network, AccountID: request.AccountID, PortalID: request.ConversationID},
	}
	if request.Draft != nil {
		job.Draft = &devicesync.Draft{Revision: request.Draft.DraftRevision, Text: request.Draft.Text,
			Instruction: request.Draft.Instruction}
	}
	stream, err := service.StreamJob(job)
	if err != nil {
		return jobStreamState{}, err
	}
	return jobStreamResponse(stream), nil
}

func (runtime *Runtime) nativeReadJobStream(request readJobStreamRequest) (jobStreamState, error) {
	service, err := runtime.targetJobService(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return jobStreamState{}, err
	}
	if service == nil {
		return stoppedJob(), nil
	}
	return jobStreamResponse(service.JobState(request.JobID)), nil
}
