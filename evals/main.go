// Command evals runs the pipeline's evals (RFC §7.5): each case of one task's dataset is one call to OpenAI through
// server/llm, graded as v1's graders did, and the run's metrics are held to evals/thresholds.json against the
// baseline in evals/baselines. A run is paid, so it needs the owner's approval; -dry-run is free.
//
//	mise run eval -- -task extract_window|classify_replyability [-dry-run] [-verbose] [-yes]
//
// The API key is OPENAI_API_KEY in the environment, or else that variable's line alone in the checkout's .env
// (key.go). -dry-run reads and checks the dataset, thresholds and baseline, and makes no call. Exit status: 0 every
// metric met its threshold, 1 one missed, 2 a usage or dataset error. The output holds case ids, metrics and failure
// codes, never content.
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
)

func main() {
	key, err := readAPIKey(os.Getenv(keyName), ".env")
	if err != nil {
		say(os.Stderr, "%v\n", err)
		os.Exit(2)
	}
	gateway := llm.New(&http.Client{Transport: llm.NewTransport()}, sensitive.NewSecret(key), runLedger)
	os.Exit(run(context.Background(), os.Args[1:], gateway, key != "", os.Stdout, os.Stderr))
}

// run runs the evals the arguments name through models; keyed says it holds an API key, so it can make calls.
func run(ctx context.Context, args []string, models *llm.Gateway, keyed bool, out, errOut io.Writer) int {
	flags := flag.NewFlagSet("evals", flag.ContinueOnError)
	flags.SetOutput(errOut)
	task := flags.String("task", "", "the task to evaluate: "+extractWindowDataset+" or "+classifyReplyabilityDataset)
	dryRun := flags.Bool("dry-run", false, "check the dataset, thresholds and baseline, and make no call")
	verbose := flags.Bool("verbose", false, "also write each language's metrics")
	flags.Bool("yes", false, "accepted for the tools' common contract; the evals never prompt")
	if err := flags.Parse(args); err != nil {
		return 2
	}
	d, err := loadTask(*task)
	var b gateBar
	if err == nil {
		b, err = readGateBar(*task)
	}
	if err != nil {
		say(errOut, "%v\n", err)
		return 2
	}
	model, prompt := models.ReadRevision(llm.Task(*task))
	perLang := map[string]int{}
	for _, c := range d.cases {
		perLang[c.readHeader().Lang]++
	}
	counts := make([]string, len(llm.AudioLanguages))
	for i, lang := range llm.AudioLanguages {
		counts[i] = fmt.Sprintf("%s %d", lang, perLang[lang])
	}
	say(out, "eval %s: model %s, prompt %s; %d cases (%s), dataset %.12s\n", *task, model, prompt, len(d.cases),
		strings.Join(counts, ", "), d.digest)
	if *dryRun {
		say(out, "dry run: no call made\n")
		return 0
	}
	if !keyed {
		say(errOut, "OPENAI_API_KEY is required, or pass -dry-run\n")
		return 2
	}
	records := runCases(ctx, models, time.Now().UTC().Format("20060102T150405Z"), d.cases)
	if summarizeRun(out, *task, d, b, records, *verbose) {
		return 0
	}
	return 1
}

// say writes to the terminal, where a failed write has nowhere to be told.
func say(w io.Writer, format string, args ...any) { _, _ = fmt.Fprintf(w, format, args...) }

func loadTask(task string) (dataset, error) {
	switch task {
	case extractWindowDataset:
		return loadDataset[extractCase](task)
	case classifyReplyabilityDataset:
		return loadDataset[replyabilityCase](task)
	}
	return dataset{}, fmt.Errorf("-task is %s or %s", extractWindowDataset, classifyReplyabilityDataset)
}
