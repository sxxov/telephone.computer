// Command tickets keeps the plan's tickets and owner steps, one Markdown file each under plan/tickets in the main
// checkout, and its features, one file each under plan/features that tickets name, and says what can start, what
// waits for review and how far each gate has come. Run it by
// `mise run t <verb>` from the main checkout or any worktree: it always reads and writes the main checkout's files.
// Every verb takes -json. Exit status: 0 done, 1 the verb was refused (an unknown ticket or verb, a bad field), 2 the
// tickets could not be read or written.
package main

import (
	"cmp"
	"errors"
	"flag"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"telephone.computer/tools/internal/frontmatter"
	"telephone.computer/tools/internal/git"
)

// errRefused marks a verb refused for what it was asked, rather than a failure to read or write.
var errRefused = errors.New("refused")

// idVerbs are the verbs that act on one ticket, named by its id; of these a feature takes show and set.
var idVerbs = []string{"show", "start", "review-me", "verdict", "done", "set"}

const usage = `usage: mise run t <verb> [flags] [args]; every verb takes -json
  list [-all] [-owner] [-status s] [-gate g] [-role r] [-sprint n] [-feature f]
                                        the plan's open tickets, in order, grouped under their open feature
  ready [-role r]                       features at design (-role: their owner), then tickets to do whose needs
                                        are all closed
  show <id>                             one ticket's file, or a feature's frontmatter and tickets by status
  new -sprint n -role r [-feature f] [-gate g] [-needs ..] [-with ..] [-risk high] [-kind gate] <title>
  new -kind owner [-needed-by ..] [-when ..] <step>
  new feature <id> -owner <role>        plan/features/<id>.md at status design, its four sections empty
  start <id> [-branch b]                in progress
  review-me <id> -branch b              waits for its review, or a green gate (drive names which)
  verdict <id> <file>                   the review's verdict file
  done <id> [<commit>]                  closed by its commit (an owner step needs none)
  set <id> key=value ...                any field but id, checked as a file is; a feature's are owner and status
  drive                                 the review queue, high-risk first, with each branch's reviewer; then what
                                        is in progress or blocked
  outcome [<name>]                      one outcome's prerequisites on main and proof gaps in this checkout; with no
                                        name, every outcome in order and the open tickets none claims; never dispatch
  progress                              done and open, by gate and by sprint`

func main() {
	common, err := git.FindCommonDir(".")
	if err != nil {
		fmt.Fprintln(os.Stderr, "tickets: finding the main checkout:", err)
		os.Exit(2)
	}
	err = run(filepath.Dir(common), os.Args[1:], time.Now().Format(time.DateOnly), os.Stdout)
	switch {
	case errors.Is(err, errRefused):
		fmt.Fprintln(os.Stderr, "tickets:", err)
		os.Exit(1)
	case err != nil:
		fmt.Fprintln(os.Stderr, "tickets:", err)
		os.Exit(2)
	}
}

// options are every verb's flags; each verb reads those it takes.
type options struct {
	json, all, owner                                                            bool
	status, gate, role, sprint, needs, with, risk, kind, neededBy, when, branch string
	feature                                                                     string
	// featureOwner is new feature's -owner, a role; for every other verb -owner is the bool above.
	featureOwner string
}

// parseFlags reads verb's flags, which may come before, between or after its arguments, and returns the arguments.
func parseFlags(verb string, args []string) (options, []string, error) {
	var o options
	fs := flag.NewFlagSet(verb, flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	fs.BoolVar(&o.json, "json", false, "")
	fs.BoolVar(&o.all, "all", false, "")
	if verb == "new" {
		fs.StringVar(&o.featureOwner, "owner", "", "")
	} else {
		fs.BoolVar(&o.owner, "owner", false, "")
	}
	for _, f := range []struct {
		name string
		to   *string
	}{
		{"status", &o.status}, {"gate", &o.gate}, {"role", &o.role}, {"sprint", &o.sprint}, {"needs", &o.needs},
		{"with", &o.with}, {"risk", &o.risk}, {"kind", &o.kind}, {"needed-by", &o.neededBy}, {"when", &o.when},
		{"branch", &o.branch}, {"feature", &o.feature},
	} {
		fs.StringVar(f.to, f.name, "", "")
	}
	var positional []string
	for {
		if err := fs.Parse(args); err != nil {
			return o, nil, fmt.Errorf("%w: %s: %w\n%s", errRefused, verb, err, usage)
		}
		if fs.NArg() == 0 {
			return o, positional, nil
		}
		positional, args = append(positional, fs.Arg(0)), fs.Args()[1:]
	}
}

// run carries out one verb, args[0], on the plan in root's Dir, on the day today (YYYY-MM-DD), writing to out.
func run(root string, args []string, today string, out io.Writer) error {
	if len(args) == 0 {
		return fmt.Errorf("%w: no verb\n%s", errRefused, usage)
	}
	verb := args[0]
	o, args, err := parseFlags(verb, args[1:])
	if err != nil {
		return err
	}
	p, err := Load(root)
	if err != nil {
		return err
	}
	switch verb {
	case "list":
		filtered := o.status != "" || o.gate != "" || o.role != "" || o.sprint != "" || o.feature != ""
		tickets := p.Sort(func(t Ticket) bool {
			return (o.all || !t.isClosed()) && (o.owner == (t.Fields["kind"] == kindOwner)) &&
				matches(t, "status", o.status) && matches(t, "role", o.role) && matches(t, "sprint", o.sprint) &&
				matches(t, "feature", o.feature) && (o.gate == "" || slices.Contains(t.listGates(), o.gate))
		})
		// A feature is listed for the tickets shown under it, and when nothing filters, for being open.
		features := p.listFeatures(func(f Feature) bool {
			return !o.owner && (slices.ContainsFunc(tickets, func(t Ticket) bool { return t.Fields["feature"] == f.readID() }) ||
				(!filtered && (o.all || !f.isClosed())))
		})
		return reportGrouped(out, p, features, tickets, o.json)
	case "ready":
		features := p.listFeatures(func(f Feature) bool {
			return f.readStatus() == featureDesign && (o.role == "" || f.readOwner() == o.role)
		})
		return reportReady(out, p, features, p.Sort(func(t Ticket) bool { return p.IsReady(t) && matches(t, "role", o.role) }), o.json)
	case "drive":
		return reportDrive(out, root, p, o.json)
	case "outcome":
		return p.reportOutcome(".", args, o.json, out)
	case "progress":
		return reportProgress(out, p, o.json)
	case "new":
		if len(args) > 0 && args[0] == kindFeature {
			return createFeature(out, p, args[1:], o.featureOwner)
		}
		return create(out, p, args, today, map[string]string{
			"sprint": o.sprint, "role": o.role, "gate": o.gate, "needs": o.needs, "with": o.with, "risk": o.risk,
			"kind": o.kind, "needed-by": o.neededBy, "when": o.when, "feature": o.feature,
		})
	}
	if !slices.Contains(idVerbs, verb) {
		return fmt.Errorf("%w: unknown verb %q\n%s", errRefused, verb, usage)
	}
	if len(args) == 0 {
		return fmt.Errorf("%w: %s needs a ticket id\n%s", errRefused, verb, usage)
	}
	if f, ok := p.features[args[0]]; ok {
		return runFeature(out, p, f, verb, args[1:], o.json)
	}
	t, err := p.Find(args[0])
	if err != nil {
		return err
	}
	if verb == "show" {
		if o.json {
			return writeJSON(out, map[string]any{"fields": t.Fields, "body": t.Body})
		}
		_, err := fmt.Fprintf(out, "%s/%s.md\n%s", Dir, t.readID(), frontmatter.Format(keys, t.Fields, t.Body))
		return err
	}
	t.Fields = maps.Clone(t.Fields)
	if err := change(t, verb, args[1:], o.branch, today); err != nil {
		return err
	}
	if err := p.Save(t); err != nil {
		return err
	}
	return reportTable(out, []Ticket{t}, o.json)
}

// change applies verb, with the arguments after the ticket's id and its -branch flag, to t's fields.
func change(t Ticket, verb string, args []string, branch, today string) error {
	switch verb {
	case "start":
		setStatus(t, inProgress, today)
		t.Fields["branch"] = cmp.Or(branch, t.Fields["branch"])
	case "review-me":
		if branch == "" && t.Fields["branch"] == "" {
			return fmt.Errorf("%w: review-me needs -branch: the branch the reviewers read", errRefused)
		}
		setStatus(t, reviewMe, today)
		t.Fields["branch"] = cmp.Or(branch, t.Fields["branch"])
	case "verdict":
		if len(args) != 1 {
			return fmt.Errorf("%w: verdict needs <id> <file>", errRefused)
		}
		t.Fields["verdict"] = args[0]
	case "done":
		if len(args) == 0 && t.Fields["kind"] != kindOwner {
			return fmt.Errorf("%w: done needs the commit that closes %s", errRefused, t.readID())
		}
		setStatus(t, done, today)
		if len(args) > 0 {
			t.Fields["commit"] = args[0]
		}
	case "set":
		for _, kv := range args {
			k, v, err := parseAssignment(kv)
			if err != nil {
				return err
			}
			if k == "id" {
				return fmt.Errorf("%w: a ticket's id is its file's name, so set can't change it", errRefused)
			}
			if k == "status" {
				setStatus(t, v, today)
			} else {
				t.Fields[k] = v
			}
		}
	}
	return nil
}

// parseAssignment splits one of set's key=value arguments.
func parseAssignment(arg string) (key, value string, err error) {
	key, value, ok := strings.Cut(arg, "=")
	if !ok {
		return "", "", fmt.Errorf("%w: %q is not key=value", errRefused, arg)
	}
	return key, value, nil
}

// create adds a ticket, or an owner step for kind owner, titled by args, with fields from new's flags; it comes last
// in the plan's order, and a ticket's body is the Goal, Notes and Done when to fill in.
func create(out io.Writer, p *Plan, args []string, today string, fields map[string]string) error {
	title := strings.Join(args, " ")
	if title == "" {
		return fmt.Errorf("%w: new needs a title", errRefused)
	}
	fields["kind"] = cmp.Or(fields["kind"], kindTicket)
	isOwner := fields["kind"] == kindOwner
	if !isOwner && (fields["sprint"] == "" || fields["role"] == "") {
		return fmt.Errorf("%w: a new ticket needs -sprint and -role", errRefused)
	}
	fields["id"] = p.FindNextID(fields["sprint"], isOwner)
	fields["title"], fields["opened"] = title, today
	fields["rank"] = strconv.Itoa(p.FindLastRank() + 10)
	fields["status"] = todo
	body := "\n- **Goal.** \n- **Notes.** \n- **Done when.** \n"
	if isOwner {
		fields["status"], body = open, ""
	}
	t := Ticket{Fields: fields, Body: body}
	if err := p.Save(t); err != nil {
		return err
	}
	_, err := fmt.Fprintf(out, "%s/%s.md\n", Dir, t.readID())
	return err
}

// setStatus moves t to status: a ticket that closes gets today as its closing day, one closed already keeps its day,
// and one reopened loses it.
func setStatus(t Ticket, status, today string) {
	wasClosed := t.isClosed()
	t.Fields["status"] = status
	switch {
	case !t.isClosed():
		t.Fields["closed"] = ""
	case !wasClosed:
		t.Fields["closed"] = today
	}
}

// matches says whether t's key is want, or want is "" (no filter).
func matches(t Ticket, key, want string) bool { return want == "" || t.Fields[key] == want }
