package main

import (
	"context"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"telephone.computer/server/llm"
)

// The datasets, thresholds and baselines, as v1's evals left them. Every case is synthetic: no real person's messages.
//
//go:embed thresholds.json baselines/extract_window.json baselines/classify_replyability.json
//go:embed baselines/generate_suggestion.json
//go:embed datasets/extract_window/*.jsonl datasets/classify_replyability/*.jsonl
//go:embed datasets/generate_suggestion/*.jsonl datasets/generate_suggestion/ask/*.jsonl thresholds.added.json
var datasetFiles embed.FS

// The tasks the runner evaluates: the pipeline's two calls and the suggestion's. refine_suggestion stays v1's: the
// product has no wand (C104).
const (
	extractWindowDataset        = "extract_window"
	classifyReplyabilityDataset = "classify_replyability"
	generateSuggestionDataset   = "generate_suggestion"
)

// taskDatasets names the tasks for -task and its errors.
const taskDatasets = extractWindowDataset + ", " + classifyReplyabilityDataset + " or " + generateSuggestionDataset

// listDatasetFolders is the folders under datasets/<task> that hold a task's files, one per language each: v1's own, and
// the ask cases' folder, which v1's scripts never open, so v1's frozen checks keep reading only the cases they know.
func listDatasetFolders(task string) []string {
	if task == generateSuggestionDataset {
		return []string{"", "ask/"}
	}
	return []string{""}
}

// casesPerLanguage is the fewest cases a language has per task, so one case moves a rate by about 3%.
const casesPerLanguage = 30

// requiredTags are the behaviours every language covers, as in v1's datasets: code-switching, prompt injection,
// time zones, a long history, and who said what.
var requiredTags = []string{"code_switching", "injection", "timezone", "long_history", "attribution"}

// datasetMemoryKinds are the kinds of useful message a memory is made from.
var datasetMemoryKinds = []string{
	"plan_date", "recurring_event", "preference_diet", "allergy_health", "address_place", "decision", "promise_todo",
	"relationship", "money_owed",
}

// extractTags are what extraction's cases also cover: each kind of memory, a remember hint on a message worth keeping
// and on small talk, captions and replies.
var extractTags = append(slices.Clone(datasetMemoryKinds), "remember", "small_talk", "caption", "reply")

// datasetHeader is what every case holds besides its task's input and expectation.
type datasetHeader struct {
	ID   string   `json:"id"`
	Lang string   `json:"-"`
	Tags []string `json:"tags"`
}

// datasetCase is one case of a task: its id, language and tags; what its expectation must hold beyond its keys; and its
// calls, graded.
type datasetCase interface {
	readHeader() *datasetHeader
	check() error
	countMessages() int
	run(ctx context.Context, models *llm.Gateway, call llm.Call) runResult
}

// dataset is one task's cases, and the digest of the files they came from, which a baseline names.
type dataset struct {
	cases  []datasetCase
	digest string
}

func loadTaskDataset(task string) (dataset, error) {
	switch task {
	case extractWindowDataset:
		return loadDataset[extractCase](task)
	case classifyReplyabilityDataset:
		return loadDataset[replyabilityCase](task)
	case generateSuggestionDataset:
		return loadDataset[suggestionCase](task)
	}
	return dataset{}, fmt.Errorf("-task is %s", taskDatasets)
}

// loadDataset reads a task's files, one per language the product understands (llm.Languages) in each of its folders,
// one case a line, as v1's eval-datasets.ts did: each line decodes into the case with no unknown key and passes its
// check, ids are unique and carry their language, and every language covers what it must. The digest is v1's,
// SHA-256 over each language's "task/lang\n" and file in llm.Languages' order, followed by each further folder's
// files, each after its "task/folder/lang\n": a task with v1's folder alone keeps v1's digest.
func loadDataset[C any, P interface {
	*C
	datasetCase
}](task string) (dataset, error) {
	hash := sha256.New()
	var all []datasetCase
	ids := map[string]bool{}
	tags := map[string][]string{}
	counts := map[string]int{}
	for _, folder := range listDatasetFolders(task) {
		for _, lang := range llm.Languages {
			name := "datasets/" + task + "/" + folder + lang + ".jsonl"
			data, err := datasetFiles.ReadFile(name)
			if err != nil {
				return dataset{}, err
			}
			hash.Write([]byte(task + "/" + folder + lang + "\n"))
			hash.Write(data)
			for i, line := range strings.Split(string(data), "\n") {
				if strings.TrimSpace(line) == "" {
					continue
				}
				c := P(new(C))
				if err := decodeCase(line, lang, c); err != nil {
					return dataset{}, fmt.Errorf("%s:%d: %w", name, i+1, err)
				}
				if ids[c.readHeader().ID] {
					return dataset{}, fmt.Errorf("%s:%d: case %s again", name, i+1, c.readHeader().ID)
				}
				ids[c.readHeader().ID] = true
				tags[lang] = append(tags[lang], c.readHeader().Tags...)
				all = append(all, c)
				counts[lang]++
			}
		}
	}
	for _, lang := range llm.Languages {
		if err := checkCovered(task, lang, counts[lang], tags[lang]); err != nil {
			return dataset{}, err
		}
	}
	return dataset{cases: all, digest: hex.EncodeToString(hash.Sum(nil))}, nil
}

func decodeCase(line, lang string, c datasetCase) error {
	dec := json.NewDecoder(strings.NewReader(line))
	dec.DisallowUnknownFields()
	if err := dec.Decode(c); err != nil {
		return err
	}
	if dec.More() {
		return errors.New("more than one case on the line")
	}
	h := c.readHeader()
	h.Lang = lang
	if !strings.HasPrefix(h.ID, lang+"-") || len(h.Tags) == 0 {
		return fmt.Errorf("case %q: an id starts with its language, and a case has tags", h.ID)
	}
	return c.check()
}

func checkCovered(task, lang string, count int, tags []string) error {
	if count < casesPerLanguage {
		return fmt.Errorf("%s: %s has %d cases, fewer than %d", task, lang, count, casesPerLanguage)
	}
	required := requiredTags
	if task == extractWindowDataset {
		required = append(slices.Clone(requiredTags), extractTags...)
	}
	for _, tag := range required {
		if !slices.Contains(tags, tag) {
			return fmt.Errorf("%s: %s has no %s case", task, lang, tag)
		}
	}
	return nil
}
