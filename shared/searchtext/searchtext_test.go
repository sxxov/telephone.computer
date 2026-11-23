package searchtext

import (
	"database/sql"
	"errors"
	"slices"
	"strings"
	"testing"

	"telephone.computer/shared/harness/templates"
)

// openIndex opens a one-column FTS5 table with the Tokenizer, with fts5vocab over it listing each token the
// tokenizer produced, and a documents table holding the original texts.
func openIndex(t *testing.T) *sql.DB {
	t.Helper()
	db := templates.Empty.Open(t)
	_, err := db.Exec(`CREATE VIRTUAL TABLE probe USING fts5(body, tokenize='` + Tokenizer + `');
		CREATE VIRTUAL TABLE probe_tokens USING fts5vocab(probe, 'instance');
		CREATE TABLE documents (id INTEGER PRIMARY KEY, text TEXT NOT NULL)`)
	if err != nil {
		t.Fatalf("create the FTS5 probe (SQLite needs FTS5: build with -tags sqlite_fts5, as mise does): %v", err)
	}
	return db
}

// column runs a query and returns its one text column, in order.
func column(t *testing.T, db *sql.DB, query string, args ...any) []string {
	t.Helper()
	rows, err := db.Query(query, args...)
	if err != nil {
		t.Fatal(err)
	}
	values := []string{}
	for rows.Next() {
		var value string
		if err := rows.Scan(&value); err != nil {
			t.Fatal(errors.Join(err, rows.Close()))
		}
		values = append(values, value)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		t.Fatal(err)
	}
	return values
}

func TestIndexTextFeedsTheTokenizerSingleCharactersAndPairs(t *testing.T) {
	cases := []struct {
		name, text, indexText string
		tokens                []string
	}{
		{"English is indexed as typed, folded by the tokenizer", "Meeting at 3pm, OK?", "Meeting at 3pm, OK?", []string{"meeting", "at", "3pm", "ok"}},
		{"Malay with a precomposed diacritic", "Jumpa di kafé esok", "Jumpa di kafé esok", []string{"jumpa", "di", "kafe", "esok"}},
		{"Malay with a decomposed diacritic and capitals", "KAFÉ Ñyonya", "KAFÉ Ñyonya", []string{"kafe", "nyonya"}},
		{"Malay reduplication splits at the hyphen", "banyak-banyak", "banyak-banyak", []string{"banyak", "banyak"}},
		{"one Chinese character", "好", "好", []string{"好"}},
		{"two Chinese characters", "你好", "你 好 你好", []string{"你", "好", "你好"}},
		{"three Chinese characters", "明天见", "明 天 见 明天 天见", []string{"明", "天", "见", "明天", "天见"}},
		{"Chinese punctuation ends a run", "你好，世界。", "你 好 你好 ， 世 界 世界 。", []string{"你", "好", "你好", "世", "界", "世界"}},
		{
			"Chinese and English without spaces", "明天meeting可以吗", "明 天 明天 meeting 可 以 吗 可以 以吗",
			[]string{"明", "天", "明天", "meeting", "可", "以", "吗", "可以", "以吗"},
		},
		{"Chinese between spaced words keeps their spaces", "ok 明天 jumpa", "ok  明 天 明天  jumpa", []string{"ok", "明", "天", "明天", "jumpa"}},
		{"repeated characters keep every token", "哈哈哈", "哈 哈 哈 哈哈 哈哈", []string{"哈", "哈", "哈", "哈哈", "哈哈"}},
		{"a digit before Chinese", "3点见", "3 点 见 点见", []string{"3", "点", "见", "点见"}},
		{"an emoji is not a token", "好👍", "好 👍", []string{"好"}},
		{"characters outside the Basic Multilingual Plane", "𠀀𠀁", "𠀀 𠀁 𠀀𠀁", []string{"𠀀", "𠀁", "𠀀𠀁"}},
		{"Malay greeting then Chinese", "Selamat pagi 早安", "Selamat pagi  早 安 早安", []string{"selamat", "pagi", "早", "安", "早安"}},
		{"empty text", "", "", []string{}},
	}
	db := openIndex(t)
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := IndexText(tc.text); got != tc.indexText {
				t.Errorf("IndexText = %q, want %q", got, tc.indexText)
			}
			if _, err := db.Exec(`DELETE FROM probe; INSERT INTO probe(rowid, body) VALUES (1, ?)`, IndexText(tc.text)); err != nil {
				t.Fatal(err)
			}
			tokens := column(t, db, `SELECT term FROM probe_tokens ORDER BY offset`)
			if !slices.Equal(tokens, tc.tokens) {
				t.Errorf("tokens %q, want %q", tokens, tc.tokens)
			}
		})
	}
}

func TestParseQueryPlansTermsAndConfirmations(t *testing.T) {
	cases := []struct {
		name, query, match string
		confirm            []string
	}{
		{"an English prefix", "meet", `"meet"*`, []string{}},
		{"a diacritic is left to the tokenizer", "Kafé", `"Kafé"*`, []string{}},
		{"every word must match", "kafe   esok", `"kafe"* AND "esok"*`, []string{}},
		{"tabs and new lines separate words", "jumpa\tdi\nkafe", `"jumpa"* AND "di"* AND "kafe"*`, []string{}},
		{"one Chinese character", "好", `"好"`, []string{}},
		{"two Chinese characters", "你好", `"你好"`, []string{}},
		{"three Chinese characters match their pairs and are confirmed", "明天见", `"明天" AND "天见"`, []string{"明天见"}},
		{"four Chinese characters", "明天见面", `"明天" AND "天见" AND "见面"`, []string{"明天见面"}},
		{"a repeated pair is one term", "哈哈哈", `"哈哈"`, []string{"哈哈哈"}},
		{"Chinese then English in one word", "明天meeting", `"明天" AND "meeting"*`, []string{}},
		{"English then Chinese in one word", "早安ok", `"早安" AND "ok"*`, []string{}},
		{"Chinese punctuation is not a term", " 你好，世界 ", `"你好" AND "世界"`, []string{}},
		{"a digit before Chinese", "3点", `"3"* AND "点"`, []string{}},
		{"quotes are escaped", `say "hi"`, `"say"* AND """hi"""*`, []string{}},
		{"punctuation inside a word stays in its phrase", "don't", `"don't"*`, []string{}},
		{"repeated terms are searched once", "明天见 kafé 明天见 kafé", `"明天" AND "天见" AND "kafé"*`, []string{"明天见"}},
		{"nothing to search for", "!!! ？", "", []string{}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			plan := ParseQuery(tc.query)
			if plan.Match != tc.match || !slices.Equal(plan.Confirm, tc.confirm) {
				t.Errorf("plan %q %q, want %q %q", plan.Match, plan.Confirm, tc.match, tc.confirm)
			}
			if want := strings.ReplaceAll(tc.match, " AND ", " OR "); plan.Any != want {
				t.Errorf("any of %q, want %q", plan.Any, want)
			}
		})
	}
}

// search runs a plan as a store does: the index match, then instr() on the matched rows' text only.
func search(t *testing.T, db *sql.DB, query string) []string {
	t.Helper()
	plan := ParseQuery(query)
	if plan.Match == "" {
		return []string{}
	}
	sqlText := `SELECT d.text FROM probe JOIN documents AS d ON d.id = probe.rowid WHERE probe MATCH ?` +
		strings.Repeat(` AND instr(d.text, ?) > 0`, len(plan.Confirm)) + ` ORDER BY d.id`
	args := []any{plan.Match}
	for _, confirm := range plan.Confirm {
		args = append(args, confirm)
	}
	return column(t, db, sqlText, args...)
}

func TestSearchFindsEnglishMalayAndChinese(t *testing.T) {
	cases := []struct {
		name      string
		documents []string
		queries   map[string][]string
	}{
		{
			name: "mixed English, Malay and Chinese messages",
			documents: []string{
				"Jumpa di kafé esok pagi", "Meeting at the KAFE tomorrow", "明天见", "明天 天见", "我们明天见面吧", "你好",
				"好的明天meeting", "哈哈哈哈", "哈哈", "Selamat pagi 早安",
			},
			queries: map[string][]string{
				"kafe":       {"Jumpa di kafé esok pagi", "Meeting at the KAFE tomorrow"},
				"Kafé":       {"Jumpa di kafé esok pagi", "Meeting at the KAFE tomorrow"},
				"KAF":        {"Jumpa di kafé esok pagi", "Meeting at the KAFE tomorrow"},
				"mee":        {"Meeting at the KAFE tomorrow", "好的明天meeting"},
				"pagi":       {"Jumpa di kafé esok pagi", "Selamat pagi 早安"},
				"esok pagi":  {"Jumpa di kafé esok pagi"},
				"好":          {"你好", "好的明天meeting"},
				"天":          {"明天见", "明天 天见", "我们明天见面吧", "好的明天meeting"},
				"你好":         {"你好"},
				"明天":         {"明天见", "明天 天见", "我们明天见面吧", "好的明天meeting"},
				"哈哈":         {"哈哈哈哈", "哈哈"},
				"明天见":        {"明天见", "我们明天见面吧"},
				"明天见面":       {"我们明天见面吧"},
				"哈哈哈":        {"哈哈哈哈"},
				"meeting 明天": {"好的明天meeting"},
				"pagi 早":     {"Selamat pagi 早安"},
				"早安":         {"Selamat pagi 早安"},
				"!!!":        {},
			},
		},
		{
			name: "Malay code-switched with English and Chinese",
			documents: []string{
				"Jom makan tengah hari?", "Makanan dah sampai", "Boleh tak kita jumpa esok? 明天可以吗",
				"Okay lah, see you nanti", "Terima kasih banyak-banyak!",
			},
			queries: map[string][]string{
				"makan":         {"Jom makan tengah hari?", "Makanan dah sampai"},
				"MAKAN":         {"Jom makan tengah hari?", "Makanan dah sampai"},
				"jumpa esok":    {"Boleh tak kita jumpa esok? 明天可以吗"},
				"esok 明天":       {"Boleh tak kita jumpa esok? 明天可以吗"},
				"可以":            {"Boleh tak kita jumpa esok? 明天可以吗"},
				"天可以":           {"Boleh tak kita jumpa esok? 明天可以吗"},
				"lah nanti":     {"Okay lah, see you nanti"},
				"see you":       {"Okay lah, see you nanti"},
				"terima kasih":  {"Terima kasih banyak-banyak!"},
				"banyak-banyak": {"Terima kasih banyak-banyak!"},
				"banyak":        {"Terima kasih banyak-banyak!"},
				"tengah hari":   {"Jom makan tengah hari?"},
				"hari makan":    {"Jom makan tengah hari?"},
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			db := openIndex(t)
			for id, text := range tc.documents {
				if _, err := db.Exec(`INSERT INTO documents(id, text) VALUES (?, ?); INSERT INTO probe(rowid, body) VALUES (?, ?)`,
					id, text, id, IndexText(text)); err != nil {
					t.Fatal(err)
				}
			}
			for query, want := range tc.queries {
				if got := search(t, db, query); !slices.Equal(got, want) {
					t.Errorf("%q found %q, want %q", query, got, want)
				}
			}
		})
	}
}

// While no range is open the source plan stays empty, so a search's source side matches nothing; an unknown format
// fails, so a store never matches a format it cannot plan.
func TestParseQueryForRangesPlansTheSourceOnlyWhileARangeIsOpen(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		source, cursor, highWater int64
		wantSource                string
		fails                     bool
	}{
		"idle":           {7, 5, 5, "", false},
		"open":           {7, 0, 5, `"kafe"*`, false},
		"unknown source": {6, 0, 5, "", true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source, target, err := ParseQueryForRanges(tc.source, 7, tc.cursor, tc.highWater, "kafe")
			if (err != nil) != tc.fails || (!tc.fails && (source.Match != tc.wantSource || target.Match != `"kafe"*`)) {
				t.Fatalf("plans %q and %q (%v), want %q and \"kafe\"*, failing %v", source.Match, target.Match, err,
					tc.wantSource, tc.fails)
			}
		})
	}
}
