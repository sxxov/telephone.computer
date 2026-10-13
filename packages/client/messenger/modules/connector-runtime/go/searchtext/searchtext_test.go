package searchtext

import (
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	_ "github.com/mattn/go-sqlite3"
)

type tokenizationFixture struct {
	Tokenizer string `json:"tokenizer"`
	Index     []struct {
		Name      string   `json:"name"`
		Text      string   `json:"text"`
		IndexText string   `json:"indexText"`
		Tokens    []string `json:"tokens"`
	} `json:"index"`
	Query []struct {
		Name    string   `json:"name"`
		Query   string   `json:"query"`
		Match   string   `json:"match"`
		Confirm []string `json:"confirm"`
	} `json:"query"`
	Search []struct {
		Name      string   `json:"name"`
		Documents []string `json:"documents"`
		Queries   []struct {
			Query   string `json:"query"`
			Matches []int  `json:"matches"`
		} `json:"queries"`
	} `json:"search"`
}

// The vectors are shared with the server's memory search (P3-05b).
func readTokenizationFixture(t *testing.T) tokenizationFixture {
	t.Helper()
	_, source, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("resolve test source path")
	}
	root := filepath.Join(filepath.Dir(source), "..", "..", "..", "..", "..", "..", "..")
	data, err := os.ReadFile(filepath.Join(root, "tests", "fixtures", "search-tokenization.json"))
	if err != nil {
		t.Fatalf("read shared search tokenization vectors: %v", err)
	}
	var fixture tokenizationFixture
	if err := json.Unmarshal(data, &fixture); err != nil || len(fixture.Index) < 10 || len(fixture.Query) < 10 || len(fixture.Search) < 1 {
		t.Fatalf("decode shared search tokenization vectors: %v", err)
	}
	if fixture.Tokenizer != Tokenizer {
		t.Fatalf("fixture tokenizer %q, want %q", fixture.Tokenizer, Tokenizer)
	}
	return fixture
}

// openIndex creates a one-column FTS5 table with the C105 tokenizer and
// fts5vocab over it, which lists each token the tokenizer produced.
func openIndex(t *testing.T) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	_, err = db.Exec(`CREATE VIRTUAL TABLE probe USING fts5(body, tokenize='` + Tokenizer + `');
		CREATE VIRTUAL TABLE probe_tokens USING fts5vocab(probe, 'instance')`)
	if err != nil {
		t.Fatalf("create FTS5 probe (build with -tags sqlite_fts5): %v", err)
	}
	return db
}

func indexedTokens(t *testing.T, db *sql.DB, text string) []string {
	t.Helper()
	if _, err := db.Exec(`DELETE FROM probe; INSERT INTO probe(rowid, body) VALUES (1, ?)`, IndexText(text)); err != nil {
		t.Fatal(err)
	}
	rows, err := db.Query(`SELECT term FROM probe_tokens ORDER BY offset`)
	if err != nil {
		t.Fatal(err)
	}
	tokens := []string{}
	for rows.Next() {
		var token string
		if err := rows.Scan(&token); err != nil {
			t.Fatal(errors.Join(err, rows.Close()))
		}
		tokens = append(tokens, token)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		t.Fatal(err)
	}
	return tokens
}

func TestIndexTextMatchesSharedVectors(t *testing.T) {
	fixture := readTokenizationFixture(t)
	db := openIndex(t)
	for _, vector := range fixture.Index {
		if got := IndexText(vector.Text); got != vector.IndexText {
			t.Errorf("%s: index text %q, want %q", vector.Name, got, vector.IndexText)
		}
		if got := indexedTokens(t, db, vector.Text); !slices.Equal(got, vector.Tokens) {
			t.Errorf("%s: tokens %q, want %q", vector.Name, got, vector.Tokens)
		}
	}
}

func TestParseQueryMatchesSharedVectors(t *testing.T) {
	for _, vector := range readTokenizationFixture(t).Query {
		plan := ParseQuery(vector.Query)
		if plan.Match != vector.Match || !slices.Equal(plan.Confirm, vector.Confirm) {
			t.Errorf("%s: plan %q %q, want %q %q", vector.Name, plan.Match, plan.Confirm, vector.Match, vector.Confirm)
		}
	}
}

// search runs a plan as the read model does: the index match, then instr()
// on the matched rows' text only.
func search(t *testing.T, db *sql.DB, plan Plan) []int {
	t.Helper()
	matches := []int{}
	if plan.Match == "" {
		return matches
	}
	query := `SELECT d.id FROM probe JOIN documents AS d ON d.id = probe.rowid WHERE probe MATCH ?` +
		strings.Repeat(` AND instr(d.text, ?) > 0`, len(plan.Confirm)) + ` ORDER BY d.id`
	args := []any{plan.Match}
	for _, confirm := range plan.Confirm {
		args = append(args, confirm)
	}
	rows, err := db.Query(query, args...)
	if err != nil {
		t.Fatalf("search %q: %v", plan.Match, err)
	}
	for rows.Next() {
		var id int
		if err := rows.Scan(&id); err != nil {
			t.Fatal(errors.Join(err, rows.Close()))
		}
		matches = append(matches, id)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		t.Fatal(err)
	}
	return matches
}

func TestSharedSearchCasesFindEnglishMalayAndChinese(t *testing.T) {
	for _, item := range readTokenizationFixture(t).Search {
		db := openIndex(t)
		if _, err := db.Exec(`CREATE TABLE documents (id INTEGER PRIMARY KEY, text TEXT NOT NULL)`); err != nil {
			t.Fatal(err)
		}
		for id, text := range item.Documents {
			if _, err := db.Exec(`INSERT INTO documents(id, text) VALUES (?, ?); INSERT INTO probe(rowid, body) VALUES (?, ?)`,
				id, text, id, IndexText(text)); err != nil {
				t.Fatal(err)
			}
		}
		for _, query := range item.Queries {
			if got := search(t, db, ParseQuery(query.Query)); !slices.Equal(got, query.Matches) {
				t.Errorf("%s: %q matched %v, want %v", item.Name, query.Query, got, query.Matches)
			}
		}
	}
}
