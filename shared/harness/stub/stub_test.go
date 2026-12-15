package stub

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/shared/harness/sink"
)

const api = "https://api.example.test/v1/items"

func buildExchange(method, url, body string, status int, answer string) Exchange {
	return Exchange{Request: Request{method, url, Body(body)}, Response: Response{Status: status, Body: Body(answer)}}
}

// expectHolding is a check that passes a JSON request whose body holds part, whatever else it holds. It names the field
// it refuses, never a header's value, which may be a credential.
func expectHolding(part string) func(http.Header, []byte) error {
	return func(header http.Header, body []byte) error {
		if kind := header.Get("Content-Type"); kind != "application/json" {
			return fmt.Errorf("Content-Type %q, want application/json", kind)
		}
		if !strings.Contains(string(body), part) {
			return fmt.Errorf("%s does not hold %s", body, part)
		}
		return nil
	}
}

// makeAnswer is an answer of status with a text body.
func makeAnswer(status int, text string) Response { return Response{Status: status, Body: Body(text)} }

var stubCases = map[string]struct {
	expect  []Exchange
	send    []Request
	answers []string // each send's answer, or "error"
	errors  []string // what the test is failed with, in order
}{
	"an expected request is answered": {
		expect: []Exchange{buildExchange("GET", api, "", 200, `{"n":1}`)}, send: []Request{{"GET", api, nil}},
		answers: []string{`200 {"n":1}`},
	},
	"a JSON body matches whatever its spacing": {
		expect: []Exchange{buildExchange("POST", api, `{"a": 1, "b": [2]}`, 201, "")},
		send:   []Request{{"POST", api, Body(`{"a":1,"b":[2]}`)}}, answers: []string{"201 "},
	},
	"identical requests are answered in order": {
		expect:  []Exchange{buildExchange("GET", api, "", 200, "one"), buildExchange("GET", api, "", 200, "two")},
		send:    []Request{{"GET", api, nil}, {"GET", api, nil}},
		answers: []string{"200 one", "200 two"},
	},
	"other requests are answered in any order": {
		expect:  []Exchange{buildExchange("GET", api+"/1", "", 200, "one"), buildExchange("GET", api+"/2", "", 200, "two")},
		send:    []Request{{"GET", api + "/2", nil}, {"GET", api + "/1", nil}},
		answers: []string{"200 two", "200 one"},
	},
	"an unexpected request fails": {
		expect: []Exchange{buildExchange("GET", api, "", 200, "")}, send: []Request{{"DELETE", api, nil}},
		answers: []string{"error"},
		errors:  []string{"unexpected DELETE " + api, "expected GET " + api + ", which the test never sent"},
	},
	"another body fails, showing both": {
		expect: []Exchange{buildExchange("POST", api, `{"a":1}`, 200, "")}, send: []Request{{"POST", api, Body(`{"a":2}`)}},
		answers: []string{"error"},
		errors:  []string{"POST " + api + " sent the body\n{\"a\":2}\nbut the stub expects\n{\"a\":1}", "never sent"},
	},
	"an exchange is answered once": {
		expect: []Exchange{buildExchange("GET", api, "", 200, "")}, send: []Request{{"GET", api, nil}, {"GET", api, nil}},
		answers: []string{"200 ", "error"}, errors: []string{"unexpected GET " + api},
	},
	"a POST that Post builds is answered": {
		expect: []Exchange{Post(api, `{"a":1}`, Response{Status: 201, Body: Body("made")})},
		send:   []Request{{"POST", api, Body(`{"a":1}`)}}, answers: []string{"201 made"},
	},
	"an exchange never asked for fails at the end": {
		expect: []Exchange{buildExchange("GET", api, "", 200, "")},
		errors: []string{"expected GET " + api + ", which the test never sent"},
	},
	"a checked exchange takes any body its check passes, seeing the header too": {
		expect: []Exchange{Expect("POST", api, expectHolding(`"a":1`), makeAnswer(201, "made"))},
		send:   []Request{{"POST", api, Body(`{"id":"7f3e","a":1}`)}}, answers: []string{"201 made"},
	},
	"a body every check refuses fails, with each check's reason": {
		expect: []Exchange{Expect("POST", api, expectHolding(`"a":1`), makeAnswer(201, "made")),
			Expect("POST", api, expectHolding(`"b":1`), makeAnswer(201, "made"))},
		send: []Request{{"POST", api, Body(`{"c":1}`)}}, answers: []string{"error"},
		errors: []string{`POST ` + api + ` passes no check: {"c":1} does not hold "a":1; {"c":1} does not hold "b":1`,
			"never sent", "never sent"},
	},
	"a checked request takes the first exchange whose check passes": {
		expect: []Exchange{Expect("POST", api, expectHolding("a"), makeAnswer(200, "one")),
			Expect("POST", api, expectHolding("b"), makeAnswer(200, "two"))},
		send:    []Request{{"POST", api, Body(`{"b":1}`)}, {"POST", api, Body(`{"a":1}`)}},
		answers: []string{"200 two", "200 one"},
	},
	"requests two checks pass are answered in order": {
		expect: []Exchange{Expect("POST", api, expectHolding("a"), makeAnswer(200, "one")),
			Expect("POST", api, expectHolding("a"), makeAnswer(200, "two"))},
		send:    []Request{{"POST", api, Body(`{"a":1}`)}, {"POST", api, Body(`{"a":2}`)}},
		answers: []string{"200 one", "200 two"},
	},
	"a body no exchange takes names what each wants": {
		expect: []Exchange{buildExchange("POST", api, `{"a":1}`, 200, ""),
			Expect("POST", api, expectHolding(`"b":1`), makeAnswer(200, ""))},
		send: []Request{{"POST", api, Body(`{"c":1}`)}}, answers: []string{"error"},
		errors: []string{"POST " + api + " sent the body\n{\"c\":1}\nbut the stub expects\n{\"a\":1}\nand passes no " +
			`check: {"c":1} does not hold "b":1`, "never sent", "never sent"},
	},
	"a checked exchange matches its method and URL": {
		expect: []Exchange{Expect("POST", api, expectHolding("a"), makeAnswer(200, ""))},
		send:   []Request{{"POST", api + "/1", Body(`{"a":1}`)}}, answers: []string{"error"},
		errors: []string{"unexpected POST " + api + "/1", "expected POST " + api + ", which the test never sent"},
	},
}

// ReadLines reads a file of expected bodies one a line, and refuses one that holds another count.
func TestReadLinesReadsEachBodyAndCountsThem(t *testing.T) {
	t.Parallel()
	file := filepath.Join(t.TempDir(), "requests.txt")
	if err := os.WriteFile(file, []byte("{\"a\":1}\n{\"b\":2}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if lines, err := ReadLines(file, 2); err != nil || !slices.Equal(lines, []string{`{"a":1}`, `{"b":2}`}) {
		t.Errorf("ReadLines = %q, %v; want both bodies", lines, err)
	}
	if _, err := ReadLines(file, 3); err == nil || !strings.Contains(err.Error(), "has 2 lines, want 3") {
		t.Errorf("Lines of 3 = %v, want it to say the file has 2", err)
	}
	if _, err := ReadLines(filepath.Join(t.TempDir(), "none.txt"), 1); err == nil {
		t.Error("Lines of a missing file did not fail")
	}
}

func TestTheStubAnswersOnlyWhatTheTestExpects(t *testing.T) {
	t.Parallel()
	for name, tc := range stubCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			stubbed := &sink.T{TB: t}
			client := New(stubbed, tc.expect...)
			var answers []string
			for _, r := range tc.send {
				req, err := http.NewRequestWithContext(t.Context(), r.Method, r.URL, strings.NewReader(string(r.Body)))
				if err != nil {
					t.Fatal(err)
				}
				req.Header.Set("Content-Type", "application/json") // which a check sees, and a match never does
				resp, err := client.Do(req)
				if err != nil {
					answers = append(answers, "error")
					continue
				}
				body, err := readBody(resp.Body)
				if err != nil {
					t.Fatal(err)
				}
				answers = append(answers, fmt.Sprintf("%d %s", resp.StatusCode, body))
			}
			if !slices.Equal(answers, tc.answers) {
				t.Errorf("answers %q; want %q", answers, tc.answers)
			}
			errors := stubbed.End()
			if len(errors) != len(tc.errors) {
				t.Fatalf("failed with %q; want %q", errors, tc.errors)
			}
			for i, want := range tc.errors {
				if !strings.Contains(errors[i], want) {
					t.Errorf("failed with %q; want it to say %q", errors[i], want)
				}
			}
		})
	}
}

// A hung exchange takes its request as any other does, and never answers it: the request ends with its context.
func TestAHungExchangeWaitsUntilTheRequestEnds(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		stubbed := &sink.T{TB: t}
		client := New(stubbed, Hold(buildExchange("GET", api, "", 200, "never")))
		ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, "GET", api, nil)
		if err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		if resp, err := client.Do(req); !errors.Is(err, context.DeadlineExceeded) || time.Since(start) != time.Minute {
			t.Errorf("Do = %v, %v after %v; want the deadline's error after a minute", resp, err, time.Since(start))
		}
		if failures := stubbed.End(); len(failures) != 0 {
			t.Errorf("failed with %q; want the exchange taken", failures)
		}
	})
}

// A held exchange takes its request as any other does, and answers it once released, however long that takes.
func TestAHeldExchangeAnswersOnceReleased(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		stubbed := &sink.T{TB: t}
		release := make(chan struct{})
		client := New(stubbed, HoldUntil(buildExchange("GET", api, "", 200, "late"), release))
		answered := make(chan string, 1)
		go func() {
			resp, err := client.Get(api)
			if err != nil {
				answered <- err.Error()
				return
			}
			defer func() { _ = resp.Body.Close() }()
			body, err := io.ReadAll(resp.Body)
			answered <- string(body) + fmt.Sprint(err)
		}()
		start := time.Now()
		time.Sleep(time.Hour)
		synctest.Wait()
		select {
		case got := <-answered:
			t.Fatalf("answered %q before the release", got)
		default:
		}
		close(release)
		if got := <-answered; got != "late<nil>" || time.Since(start) != time.Hour {
			t.Errorf("answered %q after %v; want %q at the release, an hour in", got, time.Since(start), "late<nil>")
		}
		if failures := stubbed.End(); len(failures) != 0 {
			t.Errorf("failed with %q; want the exchange taken", failures)
		}
	})
}

// A notifying exchange says when a request takes it, while its answer is held, and not before.
func TestANotifyingExchangeSaysWhenARequestTakesIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		stubbed := &sink.T{TB: t}
		taken, release := make(chan struct{}), make(chan struct{})
		client := New(stubbed, NotifyTaken(HoldUntil(buildExchange("GET", api, "", 200, "late"), release), taken))
		synctest.Wait()
		select {
		case <-taken:
			t.Fatal("said it was taken before any request")
		default:
		}
		answered := make(chan error, 1)
		go func() {
			resp, err := client.Get(api)
			if err == nil {
				err = resp.Body.Close()
			}
			answered <- err
		}()
		<-taken
		close(release)
		if err := <-answered; err != nil {
			t.Errorf("answered %v once released; want the answer", err)
		}
		if failures := stubbed.End(); len(failures) != 0 {
			t.Errorf("failed with %q; want the exchange taken", failures)
		}
	})
}

// A restarted server answers from its new stub alone, which knows nothing of the requests the last one took.
func TestARestartedServerAnswersFromItsNewStub(t *testing.T) {
	t.Parallel()
	stubbed := &sink.T{TB: t}
	server := &Restartable{}
	client := &http.Client{Transport: server}
	var answers []string
	for _, answer := range []string{"one", "two"} {
		server.Restart(New(stubbed, buildExchange("GET", api, "", 200, answer)))
		resp, err := client.Get(api)
		if err != nil {
			t.Fatal(err)
		}
		body, err := readBody(resp.Body)
		if err != nil {
			t.Fatal(err)
		}
		answers = append(answers, string(body))
	}
	if !slices.Equal(answers, []string{"one", "two"}) {
		t.Errorf("answers %q; want each restart's own", answers)
	}
	if failures := stubbed.End(); len(failures) != 0 {
		t.Errorf("failed with %q; want each stub's exchange taken", failures)
	}
}

// The stub keeps when each request came, its URL, the Authorization it carried, which no exchange matches, and its
// body, whether or not an exchange took it.
func TestTheStubKeepsWhatEachRequestWasSentWith(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		stubbed := &sink.T{TB: t}
		client := New(stubbed, buildExchange("POST", api, "one", 200, ""))
		start := time.Now()
		for _, authorization := range []string{"Bearer one", "", "Bearer two"} {
			req, err := http.NewRequestWithContext(t.Context(), "POST", api, strings.NewReader("one"))
			if err != nil {
				t.Fatal(err)
			}
			if authorization != "" {
				req.Header.Set("Authorization", authorization)
			}
			if resp, err := client.Do(req); err == nil {
				if _, err := readBody(resp.Body); err != nil {
					t.Fatal(err)
				}
			}
			time.Sleep(time.Minute)
		}
		want := []Sent{{At: start, URL: api, Authorization: "Bearer one", Body: "one"},
			{At: start.Add(time.Minute), URL: api, Body: "one"},
			{At: start.Add(2 * time.Minute), URL: api, Authorization: "Bearer two", Body: "one"}}
		if got := ListSent(client); !slices.Equal(got, want) {
			t.Errorf("ListSent = %v; want %v", got, want)
		}
		if failures := stubbed.End(); len(failures) != 2 {
			t.Errorf("failed with %q; want the two requests no exchange took", failures)
		}
	})
}

func TestACassetteWritesJSONBodiesAsJSONAndOthersAsText(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ body, encoded, read string }{
		"a JSON object":       {`{"a": [1, "x"]}`, `{"a":[1,"x"]}`, `{"a":[1,"x"]}`},
		"text":                {"data: one\n\n", `"data: one\n\n"`, "data: one\n\n"},
		"a JSON string":       {`"quoted"`, `"\"quoted\""`, `"quoted"`},
		"a number-like text":  {"42 apples", `"42 apples"`, "42 apples"},
		"bytes that are text": {"héllo", `"héllo"`, "héllo"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			encoded, err := json.Marshal(Body(tc.body))
			if err != nil || string(encoded) != tc.encoded {
				t.Fatalf("Marshal = %s, %v; want %s", encoded, err, tc.encoded)
			}
			var read Body
			if err := json.Unmarshal(encoded, &read); err != nil || string(read) != tc.read {
				t.Errorf("Unmarshal = %q, %v; want %q", read, err, tc.read)
			}
		})
	}
	if _, err := json.Marshal(Body{0xff, 0xfe}); err == nil {
		t.Error("a binary body was written to a cassette")
	}
}

// The credentials and account ids that requests carry, and that the upstream echoes or sets.
const (
	key     = "sk-test-0123456789abcdef"
	org     = "org-owner0123"
	project = "proj_owner0123"
	cookie  = "__cf_bm=cookie0123"
	reqID   = "req_0123456789"
	apiKey  = "xk-test-fedcba9876543210"
	googKey = "gk-test-0011223344556677"
)

const responses = "https://api.openai.example/v1/responses"

// actedOn are the response headers a client acts on: the body's type, and how long a 429 asks it to wait, in seconds
// and, as OpenAI also sends it, in milliseconds.
var actedOn = []string{"Content-Type", "Retry-After", "Retry-After-Ms"}

// The recorder sends through the strict stub, standing in for the network, and writes a cassette that the player
// answers the same requests from, with every header a client acts on and no credential or account id left in it, and
// nothing else changed.
func TestACassetteReplaysWhatWasRecordedWithoutItsCredentials(t *testing.T) {
	t.Parallel()
	answer := Response{Status: 200, Body: Body(`{"id":"resp_1","output_text":"hello","usage":{"output_tokens":10}}`),
		Header: http.Header{
			"Content-Type": {"application/json"}, "Set-Cookie": {cookie}, "Openai-Organization": {org},
			"X-Request-Id": {reqID},
		}}
	refusal := Response{Status: 401, Header: http.Header{"Content-Type": {"application/json"}},
		Body: Body(`{"error":{"message":"Incorrect API key provided: ` + key + `, x-api-key ` + apiKey +
			`, x-goog-api-key ` + googKey + `"}}`)}
	limited := Response{Status: 429, Body: Body(`{"error":{"code":"rate_limit_exceeded"}}`), Header: http.Header{
		"Content-Type": {"application/json"}, "Retry-After": {"2"}, "Retry-After-Ms": {"1500"},
		"X-Ratelimit-Remaining-Requests": {"0"},
	}}
	sends := []Request{
		{"POST", responses, Body(`{"model":"m","input":"hi","max_output_tokens":500,"store":false}`)},
		{"GET", "https://api.openai.example/v1/models?limit=10", nil},
		{"POST", responses, Body(`{"model":"m","input":"hi","max_output_tokens":500,"store":false}`)},
	}
	network := New(t, Exchange{Request: sends[0], Response: answer}, Exchange{Request: sends[1], Response: refusal},
		Exchange{Request: sends[2], Response: limited})
	cassette := filepath.Join(t.TempDir(), "testdata", "responses.json")
	send := func(t *testing.T, client *http.Client, credentials bool) []string {
		var got []string
		for _, r := range sends {
			req, err := http.NewRequestWithContext(t.Context(), r.Method, r.URL, strings.NewReader(string(r.Body)))
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Content-Type", "application/json") // public headers, whose values the upstream may echo
			req.Header.Set("Accept", "application/json")
			req.Header.Set("User-Agent", "stub-test")
			req.Header.Set("X-Stainless-Retry-Count", "0") // as OpenAI's SDK sends: too short for a credential
			if credentials {
				req.Header.Set("Authorization", "Bearer "+key)
				req.Header.Set("OpenAI-Organization", org)
				req.Header.Set("OpenAI-Project", project)
				req.Header.Set("X-Api-Key", apiKey)
				req.Header.Set("X-Goog-Api-Key", googKey)
			}
			resp, err := client.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			body, err := io.ReadAll(resp.Body)
			if err != nil {
				t.Fatal(err)
			}
			line := fmt.Sprint(resp.StatusCode)
			for _, name := range actedOn {
				line += fmt.Sprintf(" %s=%q", name, resp.Header.Values(name))
			}
			got = append(got, line+" "+string(body))
		}
		return got
	}

	var recorded []string
	t.Run("record", func(t *testing.T) { recorded = send(t, recordTo(t, cassette, network.Transport), true) })
	data, err := os.ReadFile(cassette)
	if err != nil {
		t.Fatal(err)
	}
	for _, secret := range []string{key, org, project, cookie, reqID, apiKey, googKey, "X-Ratelimit"} {
		if strings.Contains(string(data), secret) {
			t.Errorf("the cassette holds %s:\n%s", secret, data)
		}
	}
	t.Run("play", func(t *testing.T) {
		played := send(t, ReplayCassette(t, cassette), false)
		want := slices.Clone(recorded)
		for _, secret := range []string{key, apiKey, googKey} {
			want[1] = strings.ReplaceAll(want[1], secret, scrubbed)
		}
		if !slices.Equal(played, want) {
			t.Errorf("played %q; want what was recorded, scrubbed: %q", played, want)
		}
	})
}

// A cassette keeps a URL whole, so the recorder refuses one whose query may hold a credential: it sends nothing, and
// fails the test naming the parameter, never its value.
func TestTheRecorderRefusesAURLThatHoldsACredential(t *testing.T) {
	t.Parallel()
	// opaque holds no credential word, as a server's own token need not: a pair with no name, or a value with no =,
	// is refused by its length alone.
	const value, opaque = "v4lue-0f-the-credential", "Zq81mX0pLw7r"
	for name, tc := range map[string]struct {
		url     string
		refused bool
		secret  string // what the refusal and the cassette must not hold, value when empty
	}{
		"an api_key":              {api + "?api_key=" + value, true, ""},
		"an access_token":         {api + "?access_token=" + value, true, ""},
		"a client_secret":         {api + "?client_secret=" + value, true, ""},
		"an X-Amz-Signature":      {api + "?X-Amz-Signature=" + value, true, ""},
		"an auth":                 {api + "?auth=" + value, true, ""},
		"a pass":                  {api + "?pass=" + value, true, ""},
		"a password":              {api + "?Password=" + value, true, ""},
		"a pwd":                   {api + "?pwd=" + value, true, ""},
		"a credential":            {api + "?credential=" + value, true, ""},
		"a nameless pair":         {api + "?a=1&=" + opaque, true, opaque},
		"a nameless pair, bare":   {api + "?=" + opaque + "&a=1", true, opaque},
		"a value with no =":       {api + "?" + opaque, true, opaque},
		"a bare key":              {api + "?a=1&sk-" + opaque, true, opaque},
		"a nameless pair of none": {api + "?model=" + value + "&=10", false, ""},
		"a short bare word":       {api + "?model=" + value + "&debug", false, ""},
		"a key after a semicolon": {api + "?a=1;api_key=" + value, true, ""},
		"an escaped name":         {api + "?api%5Fk%65y=" + value, true, ""},
		"user information":        {"https://alice:" + value + "@api.example.test/v1/items", true, ""},
		"no credential":           {api + "?limit=10&model=" + value, false, ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			refused := tc.refused
			var network []Exchange // the strict stub fails t for a request it does not expect
			if !refused {
				network = append(network, buildExchange("GET", tc.url, "", 200, "ok"))
			}
			recording, cassette := &sink.T{TB: t}, filepath.Join(t.TempDir(), "cassette.json")
			req, err := http.NewRequestWithContext(t.Context(), "GET", tc.url, nil)
			if err != nil {
				t.Fatal(err)
			}
			_, sendErr := recordTo(recording, cassette, New(t, network...).Transport).Do(req)
			reported := strings.Join(recording.End(), "\n")
			data, err := os.ReadFile(cassette)
			if err != nil {
				t.Fatal(err)
			}
			if refused && (sendErr == nil || !strings.Contains(reported, "may hold a credential") ||
				strings.Contains(reported+string(data), cmp.Or(tc.secret, value))) {
				t.Errorf("sent: %v; reported %q; recorded %s; want a refusal that names no value", sendErr, reported, data)
			}
			if !refused && (sendErr != nil || reported != "" || !strings.Contains(string(data), value)) {
				t.Errorf("sent: %v; reported %q; recorded %s; want the exchange recorded", sendErr, reported, data)
			}
		})
	}
}
