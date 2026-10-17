package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"time"
)

// The API calls the sync service makes (contracts http/*.ts). Responses are
// read leniently, as parseResponse reads them: undeclared fields are ignored
// and an unknown kind is "unsupported", so the server can add both.

// appVersionHeader is APP_VERSION_HEADER: every /v2 request names the app version.
const appVersionHeader = "x-telephone-computer-app-version"

// appOrigin is the origin the app's own requests send with a session cookie.
const appOrigin = "telephone-computer://"

// maxAnswerBytes bounds one API answer; the largest, a history run of 4,096
// jobs, is far below it.
const maxAnswerBytes = 4 << 20

var (
	jobIDPattern  = regexp.MustCompile(`^[A-Za-z0-9_.:/-]{1,128}$`)
	ticketPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)
)

// errUnsupported is an answer this version cannot read.
var errUnsupported = errors.New("unsupported API answer")

// answer is one API response: its kind, the fields it carries and the
// server's Retry-After and clock.
type answer struct {
	Status     int
	Kind       string
	RetryAfter time.Duration
	ServerTime time.Time
	fields     map[string]json.RawMessage
}

func (a answer) field(name string, into any) error {
	raw, ok := a.fields[name]
	if !ok {
		return fmt.Errorf("%w: %s without %s", errUnsupported, a.Kind, name)
	}
	if err := json.Unmarshal(raw, into); err != nil {
		return fmt.Errorf("%w: %s.%s: %v", errUnsupported, a.Kind, name, err)
	}
	return nil
}

type apiClient struct {
	origin     string
	appVersion string
	session    string
	client     *http.Client
}

func parseRetryAfter(value string, now time.Time) time.Duration {
	if seconds, err := strconv.Atoi(value); err == nil && seconds >= 0 {
		return time.Duration(seconds) * time.Second
	}
	if when, err := http.ParseTime(value); err == nil && when.After(now) {
		return when.Sub(now)
	}
	return 0
}

// call sends one JSON request with the session and reads its answer. A
// transport failure or an unreadable answer is an error; every answer the
// contract names comes back as its kind.
func (a *apiClient) call(ctx context.Context, method, path string, body any) (answer, error) {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	var reader io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			return answer{}, fmt.Errorf("encode API request: %w", err)
		}
		reader = bytes.NewReader(encoded)
	}
	request, err := http.NewRequestWithContext(ctx, method, a.origin+path, reader)
	if err != nil {
		return answer{}, fmt.Errorf("build API request: %w", err)
	}
	request.Header.Set(appVersionHeader, a.appVersion)
	request.Header.Set("Accept", "application/json")
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	if a.session != "" {
		request.Header.Set("Cookie", a.session)
		request.Header.Set("expo-origin", appOrigin)
	}
	response, err := a.client.Do(request)
	if err != nil {
		return answer{}, fmt.Errorf("API request: %w", err)
	}
	defer response.Body.Close()
	return readAnswer(response)
}

func readAnswer(response *http.Response) (answer, error) {
	result := answer{Status: response.StatusCode}
	if date, err := http.ParseTime(response.Header.Get("Date")); err == nil {
		result.ServerTime = date
	}
	now := time.Now()
	if !result.ServerTime.IsZero() {
		now = result.ServerTime
	}
	result.RetryAfter = parseRetryAfter(response.Header.Get("Retry-After"), now)
	payload, err := io.ReadAll(io.LimitReader(response.Body, maxAnswerBytes+1))
	if err != nil {
		return answer{}, fmt.Errorf("read API answer: %w", err)
	}
	if len(payload) > maxAnswerBytes || json.Unmarshal(payload, &result.fields) != nil {
		return answer{}, fmt.Errorf("%w: status %d", errUnsupported, response.StatusCode)
	}
	if err := json.Unmarshal(result.fields["kind"], &result.Kind); err != nil || result.Kind == "" {
		return answer{}, fmt.Errorf("%w: status %d without kind", errUnsupported, response.StatusCode)
	}
	return result, nil
}

func chatPath(chatKey, suffix string) string {
	return "/v2/chats/" + url.PathEscape(chatKey) + suffix
}

// chatRef is a CanonicalChatRef: the device names a chat by account and conversation.
type chatRef struct {
	Network        string `json:"network"`
	AccountID      string `json:"accountId"`
	ConversationID string `json:"conversationId"`
}

// registerChats is `PUT /v2/chats` (P1-18); `registered` lists each chat's key in order.
func (a *apiClient) registerChats(ctx context.Context, refs []chatRef) (answer, []string, error) {
	result, err := a.call(ctx, http.MethodPut, "/v2/chats", map[string]any{"chats": refs})
	if err != nil || result.Kind != "registered" {
		return result, nil, err
	}
	var items []struct {
		ChatKey string `json:"chatKey"`
	}
	if err := result.field("items", &items); err != nil || len(items) != len(refs) {
		return result, nil, errors.Join(errUnsupported, err)
	}
	keys := make([]string, len(items))
	for index, item := range items {
		keys[index] = item.ChatKey
	}
	return result, keys, nil
}

// lockAnswer is an upload lock answer (P1-08): `granted` names its generation.
type lockAnswer struct {
	answer
	Generation int64
	ExpiresAt  int64
}

func (a *apiClient) lock(ctx context.Context, method, chatKey string, generation int64) (lockAnswer, error) {
	var body any = map[string]any{}
	if generation > 0 {
		body = map[string]any{"generation": generation}
	}
	result, err := a.call(ctx, method, chatPath(chatKey, "/upload-lock"), body)
	if err != nil {
		return lockAnswer{}, err
	}
	answer := lockAnswer{answer: result, Generation: generation}
	if result.Kind == "granted" {
		err = result.field("generation", &answer.Generation)
	}
	if err == nil && (result.Kind == "granted" || result.Kind == "ok" || result.Kind == "chat_upload_locked") &&
		method != http.MethodDelete {
		err = result.field("expiresAt", &answer.ExpiresAt)
	}
	return answer, err
}

// jobAnswer is an enqueue answer: `enqueued` and `existing` name the job.
type jobAnswer struct {
	answer
	JobID string
}

func readJob(result answer, err error) (jobAnswer, error) {
	if err != nil {
		return jobAnswer{}, err
	}
	job := jobAnswer{answer: result}
	if result.Kind == "enqueued" || result.Kind == "existing" {
		if err := result.field("jobId", &job.JobID); err != nil || !jobIDPattern.MatchString(job.JobID) {
			return jobAnswer{}, errors.Join(errUnsupported, err)
		}
	}
	return job, nil
}

// enqueueWindow is `POST /v2/chats/{chatKey}/windows` (P2-03).
func (a *apiClient) enqueueWindow(ctx context.Context, chatKey string, window descriptor) (jobAnswer, error) {
	return readJob(a.call(ctx, http.MethodPost, chatPath(chatKey, "/windows"), window))
}

// rememberWindowRequest is EnqueueWindow with its rememberRequestId (P3-18).
type rememberWindowRequest struct {
	descriptor
	RememberRequestID string `json:"rememberRequestId"`
}

// enqueueRememberWindow is `POST /v2/chats/{chatKey}/windows` for a window
// that carries a Remember this request (P3-18). Its answers are a live
// window's and `remember_unavailable`.
func (a *apiClient) enqueueRememberWindow(ctx context.Context, chatKey string, window descriptor, requestID string) (jobAnswer, error) {
	body := rememberWindowRequest{descriptor: window, RememberRequestID: requestID}
	return readJob(a.call(ctx, http.MethodPost, chatPath(chatKey, "/windows"), body))
}

// rememberRequest is one open Remember this request the API lists.
type rememberRequest struct {
	RequestID       string `json:"requestId"`
	ChatKey         string `json:"chatKey"`
	SourceMessageID string `json:"sourceMessageId"`
}

type rememberList struct {
	answer
	Items []rememberRequest
}

// openRemembers is `GET /v2/memories/remember` (P3-18): the caller's
// requests no window was enqueued for yet, oldest first.
func (a *apiClient) openRemembers(ctx context.Context) (rememberList, error) {
	result, err := a.call(ctx, http.MethodGet, "/v2/memories/remember", nil)
	list := rememberList{answer: result}
	if err != nil || result.Kind != "requests" {
		return list, err
	}
	if err := result.field("items", &list.Items); err != nil {
		return rememberList{}, err
	}
	return list, nil
}

// sourceChange is `POST /v2/chats/{chatKey}/source-changes` (P2-07, P2-13).
func (a *apiClient) sourceChange(ctx context.Context, chatKey string, change changePayload) (jobAnswer, error) {
	body := map[string]any{
		"sourceMessageId": change.SourceMessageID, "kind": change.Kind,
		"revision": change.Revision, "digest": change.Digest,
	}
	if change.Kind == "edit" && change.Window != nil {
		body["revisionOrder"] = change.RevisionOrder
		body["window"] = map[string]any{"fromSeq": change.Window.FromSeq, "throughSeq": change.Window.ThroughSeq,
			"messageCount": change.Window.MessageCount}
	}
	return readJob(a.call(ctx, http.MethodPost, chatPath(chatKey, "/source-changes"), body))
}

// historyJob is one job of a history run: the window index range it covers.
type historyJob struct {
	JobID         string `json:"jobId"`
	FromWindow    int64  `json:"fromWindow"`
	ThroughWindow int64  `json:"throughWindow"`
}

type runAnswer struct {
	answer
	RunID string
	Jobs  []historyJob
}

// startHistoryRun is `POST /v2/chats/{chatKey}/history-runs` (P2-08).
func (a *apiClient) startHistoryRun(ctx context.Context, chatKey string, run historyPayload) (runAnswer, error) {
	result, err := a.call(ctx, http.MethodPost, chatPath(chatKey, "/history-runs"), map[string]any{
		"windows": run.Windows, "discovered": run.Discovered, "fetched": run.Fetched, "committed": run.Committed,
	})
	if err != nil {
		return runAnswer{}, err
	}
	answer := runAnswer{answer: result}
	if result.Kind != "created" && result.Kind != "existing" {
		return answer, nil
	}
	if err := errors.Join(result.field("runId", &answer.RunID), result.field("jobs", &answer.Jobs)); err != nil {
		return runAnswer{}, err
	}
	for _, job := range answer.Jobs {
		if !jobIDPattern.MatchString(job.JobID) || job.FromWindow < 0 || job.ThroughWindow < job.FromWindow ||
			job.ThroughWindow >= int64(len(run.Windows)) {
			return runAnswer{}, fmt.Errorf("%w: history job outside its run", errUnsupported)
		}
	}
	return answer, nil
}

// sourceStatus is `POST /v2/chats/{chatKey}/source-status` (M3b): whether
// the owner's tenant already holds each of keys, in order.
func (a *apiClient) sourceStatus(ctx context.Context, chatKey string, keys []sourceKey) (answer, []bool, error) {
	result, err := a.call(ctx, http.MethodPost, chatPath(chatKey, "/source-status"), map[string]any{"messages": keys})
	if err != nil || result.Kind != "status" {
		return result, nil, err
	}
	var committed []bool
	if err := result.field("committed", &committed); err != nil {
		return answer{}, nil, err
	}
	if len(committed) != len(keys) {
		return answer{}, nil, fmt.Errorf("%w: %d answers for %d messages", errUnsupported, len(committed), len(keys))
	}
	return result, committed, nil
}

type ticketAnswer struct {
	answer
	Ticket string
}

// streamTicket is `POST /v2/jobs/{jobId}/stream-ticket` (P2-02, P2-03).
func (a *apiClient) streamTicket(ctx context.Context, jobID string) (ticketAnswer, error) {
	result, err := a.call(ctx, http.MethodPost, "/v2/jobs/"+url.PathEscape(jobID)+"/stream-ticket", map[string]any{})
	if err != nil {
		return ticketAnswer{}, err
	}
	answer := ticketAnswer{answer: result}
	if result.Kind == "issued" {
		if err := result.field("ticket", &answer.Ticket); err != nil || !ticketPattern.MatchString(answer.Ticket) {
			return ticketAnswer{}, errors.Join(errUnsupported, err)
		}
	}
	return answer, nil
}

// registerDevice is `POST /v2/devices`: it registers this phone as a device of
// the account, or confirms it (and keeps the model the phone reports now).
func (a *apiClient) registerDevice(ctx context.Context, installationID, model string) (answer, error) {
	body := map[string]any{"installationId": installationID}
	if model != "" {
		body["model"] = model
	}
	return a.call(ctx, http.MethodPost, "/v2/devices", body)
}

// putSetupSummary is `PUT /v2/devices/self/setup` (FT-08): this connection's
// content-free checklist. `stored` keeps it; `too_soon` names the wait
// (retryAfterMs, and Retry-After) before the device may write again.
func (a *apiClient) putSetupSummary(ctx context.Context, summary summaryBody) (answer, error) {
	return a.call(ctx, http.MethodPut, "/v2/devices/self/setup", summary)
}
