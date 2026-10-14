//go:build integration

package sync

import (
	"bufio"
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	stdsync "sync"
	"syscall"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
)

// The integration harness: the real API (packages/server/api, Bun) with
// local worker machines running the real ingest worker, whose model
// endpoint (WORKER_LLM_BASE_URL) is a fake on loopback. Nothing here calls a
// paid service.

// fakeLLM answers the worker's OpenAI calls: synthetic embeddings, no
// memories, and no replyable targets.
type fakeLLM struct {
	mu     stdsync.Mutex
	calls  map[string]int
	server *httptest.Server
}

func startFakeLLM(t *testing.T) *fakeLLM {
	llm := &fakeLLM{calls: map[string]int{}}
	llm.server = httptest.NewServer(http.HandlerFunc(llm.serve))
	t.Cleanup(llm.server.Close)
	return llm
}

func (llm *fakeLLM) count(task string) int {
	llm.mu.Lock()
	defer llm.mu.Unlock()
	return llm.calls[task]
}

func syntheticVector(text string, dims int) []float64 {
	hash := fnv.New64a()
	hash.Write([]byte(text))
	state := hash.Sum64() | 1
	vector := make([]float64, dims)
	for index := range vector {
		state ^= state << 13
		state ^= state >> 7
		state ^= state << 17
		vector[index] = float64(state%2000)/1000 - 0.999
	}
	return vector
}

func (llm *fakeLLM) serve(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	var body struct {
		Model      string                                 `json:"model"`
		Input      any                                    `json:"input"`
		Dimensions int                                    `json:"dimensions"`
		Text       struct{ Format struct{ Name string } } `json:"text"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		w.WriteHeader(400)
		return
	}
	switch r.URL.Path {
	case "/v1/embeddings":
		texts, _ := body.Input.([]any)
		data := make([]map[string]any, len(texts))
		for index, text := range texts {
			data[index] = map[string]any{"object": "embedding", "index": index,
				"embedding": syntheticVector(fmt.Sprint(text), body.Dimensions)}
		}
		llm.record("embed")
		_ = json.NewEncoder(w).Encode(map[string]any{"object": "list", "model": body.Model, "data": data,
			"usage": map[string]any{"prompt_tokens": 8 * len(texts), "total_tokens": 8 * len(texts)}})
	case "/v1/responses":
		llm.respond(w, body.Text.Format.Name, body.Input)
	default:
		w.WriteHeader(404)
	}
}

func (llm *fakeLLM) record(task string) {
	llm.mu.Lock()
	llm.calls[task]++
	llm.mu.Unlock()
}

func (llm *fakeLLM) respond(w http.ResponseWriter, format string, input any) {
	var answer any
	switch format {
	case "window_memories_v1":
		answer = map[string]any{"memories": []any{}}
	case "window_replyability_v1":
		messages, _ := input.([]any)
		var content struct {
			Targets []string `json:"targets"`
		}
		if len(messages) > 1 {
			text, _ := messages[1].(map[string]any)["content"].(string)
			_ = json.Unmarshal([]byte(text), &content)
		}
		targets := make([]map[string]any, len(content.Targets))
		for index, id := range content.Targets {
			targets[index] = map[string]any{"id": id, "replyable": false}
		}
		answer = map[string]any{"targets": targets}
	default:
		w.WriteHeader(400)
		return
	}
	llm.record(format)
	text, _ := json.Marshal(answer)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"object": "response", "status": "completed", "model": "gpt-6-luna",
		"output": []any{
			map[string]any{"type": "reasoning", "id": "rs_1", "summary": []any{}, "encrypted_content": "opaque"},
			map[string]any{"type": "message", "id": "msg_1", "role": "assistant", "status": "completed",
				"content": []any{map[string]any{"type": "output_text", "text": string(text)}}},
		},
		"usage": map[string]any{"input_tokens": 100, "output_tokens": 20, "total_tokens": 120,
			"input_tokens_details":  map[string]any{"cached_tokens": 0},
			"output_tokens_details": map[string]any{"reasoning_tokens": 0}},
	})
}

// apiProcess is one running API with local machines.
type apiProcess struct {
	t          *testing.T
	root       string
	dir        string
	origin     string
	authOrigin string
	controlDB  string
	tenants    string
	machines   string
	cmd        *exec.Cmd
}

func freePort(t *testing.T) int {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	return listener.Addr().(*net.TCPAddr).Port
}

func repositoryRoot(t *testing.T) string {
	root, err := filepath.Abs("../../../../../../..")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, "packages/server/api/src/main.ts")); err != nil {
		t.Fatalf("repository root not found from %s: %v", root, err)
	}
	return root
}

func startAPI(t *testing.T, llm *fakeLLM) *apiProcess {
	bun, err := exec.LookPath("bun")
	if err != nil {
		t.Skip("bun is not on PATH")
	}
	api := &apiProcess{t: t, root: repositoryRoot(t), dir: t.TempDir()}
	port, private := freePort(t), freePort(t)
	api.origin = fmt.Sprintf("http://127.0.0.1:%d", port)
	api.authOrigin = fmt.Sprintf("https://127.0.0.1:%d", port)
	api.controlDB = filepath.Join(api.dir, "control.db")
	api.tenants = filepath.Join(api.dir, "tenants")
	api.machines = filepath.Join(api.dir, "machines")
	for _, dir := range []string{api.tenants, api.machines} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	env := []string{
		"PATH=" + os.Getenv("PATH"), "HOME=" + os.Getenv("HOME"),
		fmt.Sprintf("PORT=%d", port), "PUBLIC_HOST=127.0.0.1", fmt.Sprintf("PRIVATE_PORT=%d", private),
		"PRIVATE_HOST=127.0.0.1", "MIN_APP_VERSION=1.2.3", "SHUTDOWN_GRACE_MS=2000",
		"CONTROL_DB_URL=file://" + api.controlDB, "TENANT_DB_PROVIDER=file", "TENANT_DB_FILE_ROOT=" + api.tenants,
		"AUTH_BASE_URL=" + api.authOrigin, "AUTH_SECRET=synthetic-auth-secret-for-local-tests-only",
		"SMTP_HOST=127.0.0.1", "SMTP_PORT=465", "SMTP_TLS_MODE=implicit_tls", "SMTP_USER=synthetic-user",
		"SMTP_PASSWORD=synthetic-password", "AUTH_EMAIL_FROM=auth@example.test", "OPENAI_API_KEY=synthetic-openai-key",
		"WORKER_MACHINES=local", "LOCAL_MACHINES_ROOT=" + api.machines,
		"LOCAL_WORKER_ENTRYPOINT=" + filepath.Join(api.root, "packages/server/ingest-worker/src/main.ts"),
		fmt.Sprintf("API_PRIVATE_URL=http://127.0.0.1:%d", private),
		"JOB_CAPABILITY_SECRET=capability-secret-for-local-tests-only",
		"WORKER_LLM_BASE_URL=" + llm.server.URL + "/v1/", "WORKER_LLM_API_KEY=synthetic-openai-key",
	}
	migrate := exec.Command(bun, "--no-env-file", "packages/server/api/src/migrate.ts")
	migrate.Dir, migrate.Env = api.root, env
	if output, err := migrate.CombinedOutput(); err != nil {
		t.Fatalf("migrate the control DB: %v\n%s", err, output)
	}
	api.cmd = exec.Command(bun, "--no-env-file", "packages/server/api/src/main.ts")
	api.cmd.Dir, api.cmd.Env = api.root, env
	stdout, err := api.cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	api.cmd.Stderr = os.Stderr
	if err := api.cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(api.stop)
	listening := make(chan struct{})
	var copy io.Writer = io.Discard
	if dir := os.Getenv("SYNC_INTEGRATION_LOGS"); dir != "" {
		file, err := os.Create(filepath.Join(dir, "api.log"))
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = file.Close() })
		copy = file
	}
	go api.watch(io.TeeReader(stdout, copy), listening)
	select {
	case <-listening:
	case <-time.After(60 * time.Second):
		t.Fatal("the API did not start listening")
	}
	return api
}

// watch follows the API's log lines and reports when both listeners are up.
func (api *apiProcess) watch(stdout io.Reader, listening chan struct{}) {
	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 1<<20), 1<<20)
	up := map[string]bool{}
	for scanner.Scan() {
		var line struct {
			Event string `json:"event"`
			Kind  string `json:"kind"`
		}
		if json.Unmarshal(scanner.Bytes(), &line) == nil && line.Event == "api.listening" {
			up[line.Kind] = true
			if up["public"] && up["private"] && listening != nil {
				close(listening)
				listening = nil
			}
		}
	}
}

func (api *apiProcess) stop() {
	_ = api.cmd.Process.Signal(syscall.SIGTERM)
	done := make(chan struct{})
	go func() { _ = api.cmd.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		_ = api.cmd.Process.Kill()
	}
	registry, err := sql.Open("sqlite3", "file:"+filepath.Join(api.machines, "registry", "registry.sqlite")+"?mode=ro")
	if err != nil {
		return
	}
	defer registry.Close()
	rows, err := registry.Query(`SELECT pid FROM machine_events WHERE kind = 'booted' AND pid IS NOT NULL`)
	if err != nil {
		return
	}
	defer rows.Close()
	for rows.Next() {
		var pid int
		if rows.Scan(&pid) == nil {
			_ = syscall.Kill(pid, syscall.SIGKILL)
		}
	}
}

// session is one signed-in API session: its Cookie header.
type session struct {
	api    *apiProcess
	cookie string
	userID string
}

func (api *apiProcess) request(cookie, method, path string, body any) (int, map[string]any, http.Header) {
	api.t.Helper()
	encoded, _ := json.Marshal(body)
	request, err := http.NewRequest(method, api.origin+path, bytes.NewReader(encoded))
	if err != nil {
		api.t.Fatal(err)
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set(appVersionHeader, "1.2.3")
	if cookie != "" {
		request.Header.Set("Cookie", cookie)
		request.Header.Set("Origin", api.authOrigin)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		api.t.Fatal(err)
	}
	defer response.Body.Close()
	var answer map[string]any
	_ = json.NewDecoder(response.Body).Decode(&answer)
	return response.StatusCode, answer, response.Header
}

// signUp creates a verified user and returns its email.
func (api *apiProcess) signUp(email string) {
	status, answer, _ := api.request("", http.MethodPost, "/api/auth/sign-up/email",
		map[string]any{"email": email, "password": "synthetic-password-1", "name": "Sync test"})
	if status != 200 {
		api.t.Fatalf("sign up = %d %v", status, answer)
	}
	api.exec(`UPDATE "user" SET "emailVerified" = 1 WHERE email = ?`, email)
}

func (api *apiProcess) signIn(email string) *session {
	status, answer, header := api.request("", http.MethodPost, "/api/auth/sign-in/email",
		map[string]any{"email": email, "password": "synthetic-password-1"})
	if status != 200 {
		api.t.Fatalf("sign in = %d %v", status, answer)
	}
	cookies := []string{}
	for _, value := range header.Values("Set-Cookie") {
		cookies = append(cookies, strings.TrimSpace(strings.Split(value, ";")[0]))
	}
	user, _ := answer["user"].(map[string]any)
	return &session{api: api, cookie: strings.Join(cookies, "; "), userID: fmt.Sprint(user["id"])}
}

func (api *apiProcess) exec(statement string, args ...any) {
	db, err := sql.Open("sqlite3", "file:"+api.controlDB+"?_busy_timeout=10000")
	if err != nil {
		api.t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(statement, args...); err != nil {
		api.t.Fatalf("%s: %v", statement, err)
	}
}

func (s *session) call(method, path string, body any) (int, map[string]any) {
	status, answer, _ := s.api.request(s.cookie, method, path, body)
	return status, answer
}

func (s *session) must(method, path string, body any, kinds ...string) map[string]any {
	s.api.t.Helper()
	status, answer := s.call(method, path, body)
	for _, kind := range kinds {
		if answer["kind"] == kind {
			return answer
		}
	}
	s.api.t.Fatalf("%s %s = %d %v", method, path, status, answer)
	return nil
}
