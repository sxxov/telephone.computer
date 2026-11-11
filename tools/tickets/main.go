// Command tickets keeps the plan's tickets and owner steps, one Markdown file each under plan/tickets in the main
// checkout, and says what can start, what waits for review and how far each gate has come. Run it by
// `mise run t <verb>` from the main checkout or any worktree: it always reads and writes the main checkout's files.
// Every verb takes -json. Exit status: 0 done, 1 the verb was refused (an unknown ticket or verb, a bad field), 2 the
// tickets could not be read or written.
package main

import (
	"cmp"
	"encoding/json"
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

const usage = `usage: mise run t <verb> [flags] [args]; every verb takes -json
  list [-all] [-owner] [-status s] [-gate g] [-role r] [-sprint n]   the plan's open tickets, in order
  ready [-role r]                       tickets to do whose needs are all closed
  show <id>                             one ticket's file
  new -sprint n -role r [-gate g] [-needs ..] [-with ..] [-risk high] [-kind gate] <title>
  new -kind owner [-needed-by ..] [-when ..] <step>
  start <id> [-branch b]                in progress
  review-me <id> -branch b              waits for the next review drive
  verdict <id> <file>                   the review's verdict file
  done <id> [<commit>]                  closed by its commit (an owner step needs none)
  set <id> key=value ...                any field, checked as a file is
  drive                                 the review queue, high-risk first; then what is in progress or blocked
  progress                              done and open, by gate and by sprint`

func main() {
	common, err := git.CommonDir(".")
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
}

// parseFlags reads verb's flags, which may come before, between or after its arguments, and returns the arguments.
func parseFlags(verb string, args []string) (options, []string, error) {
	var o options
	fs := flag.NewFlagSet(verb, flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	fs.BoolVar(&o.json, "json", false, "")
	fs.BoolVar(&o.all, "all", false, "")
	fs.BoolVar(&o.owner, "owner", false, "")
	for _, f := range []struct {
		name string
		to   *string
	}{
		{"status", &o.status}, {"gate", &o.gate}, {"role", &o.role}, {"sprint", &o.sprint}, {"needs", &o.needs},
		{"with", &o.with}, {"risk", &o.risk}, {"kind", &o.kind}, {"needed-by", &o.neededBy}, {"when", &o.when},
		{"branch", &o.branch},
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
	list := func(tickets []Ticket) error { return table(out, tickets, o.json) }
	switch verb {
	case "list":
		return list(p.Sorted(func(t Ticket) bool {
			return (o.all || !t.closed()) && (o.owner == (t.Fields["kind"] == kindOwner)) &&
				matches(t, "status", o.status) && matches(t, "role", o.role) && matches(t, "sprint", o.sprint) &&
				(o.gate == "" || slices.Contains(t.gates(), o.gate))
		}))
	case "ready":
		return list(p.Sorted(func(t Ticket) bool { return p.Ready(t) && matches(t, "role", o.role) }))
	case "drive":
		return drive(out, p, o.json)
	case "progress":
		return progress(out, p, o.json)
	case "new":
		return create(out, p, args, today, map[string]string{
			"sprint": o.sprint, "role": o.role, "gate": o.gate, "needs": o.needs, "with": o.with, "risk": o.risk,
			"kind": o.kind, "needed-by": o.neededBy, "when": o.when,
		})
	}
	if len(args) == 0 {
		return fmt.Errorf("%w: %s needs a ticket id\n%s", errRefused, verb, usage)
	}
	t, err := p.Get(args[0])
	if err != nil {
		return err
	}
	if verb == "show" {
		if o.json {
			return writeJSON(out, map[string]any{"fields": t.Fields, "body": t.Body})
		}
		_, err := fmt.Fprintf(out, "%s/%s.md\n%s", Dir, t.id(), frontmatter.Format(keys, t.Fields, t.Body))
		return err
	}
	t.Fields = maps.Clone(t.Fields)
	if err := change(t, verb, args[1:], o.branch, today); err != nil {
		return err
	}
	if err := p.Save(t); err != nil {
		return err
	}
	return table(out, []Ticket{t}, o.json)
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
			return fmt.Errorf("%w: done needs the commit that closes %s", errRefused, t.id())
		}
		setStatus(t, done, today)
		if len(args) > 0 {
			t.Fields["commit"] = args[0]
		}
	case "set":
		for _, kv := range args {
			k, v, ok := strings.Cut(kv, "=")
			if !ok {
				return fmt.Errorf("%w: %q is not key=value", errRefused, kv)
			}
			if k == "status" {
				setStatus(t, v, today)
			} else {
				t.Fields[k] = v
			}
		}
	default:
		return fmt.Errorf("%w: unknown verb %q\n%s", errRefused, verb, usage)
	}
	return nil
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
	fields["id"] = p.NextID(fields["sprint"], isOwner)
	fields["title"], fields["opened"] = title, today
	fields["rank"] = strconv.Itoa(p.LastRank() + 10)
	fields["status"] = todo
	body := "\n- **Goal.** \n- **Notes.** \n- **Done when.** \n"
	if isOwner {
		fields["status"], body = open, ""
	}
	t := Ticket{Fields: fields, Body: body}
	if err := p.Save(t); err != nil {
		return err
	}
	_, err := fmt.Fprintf(out, "%s/%s.md\n", Dir, t.id())
	return err
}

// setStatus moves t to status: a closed ticket gets today as its closing day, and one reopened loses it.
func setStatus(t Ticket, status, today string) {
	t.Fields["status"] = status
	t.Fields["closed"] = ""
	if t.closed() {
		t.Fields["closed"] = today
	}
}

// matches says whether t's key is want, or want is "" (no filter).
func matches(t Ticket, key, want string) bool { return want == "" || t.Fields[key] == want }

// table writes list as a Markdown table, the plan's old status table's columns, or as JSON: each ticket's fields.
func table(out io.Writer, list []Ticket, asJSON bool) error {
	if asJSON {
		rows := make([]map[string]string, 0, len(list))
		for _, t := range list {
			rows = append(rows, t.Fields)
		}
		return writeJSON(out, rows)
	}
	var b strings.Builder
	b.WriteString("| ID | Ticket | Role | Needs | Gate | Risk | Status | Branch |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n")
	for _, t := range list {
		f := t.Fields
		role, gate := f["role"], f["gate"]
		if f["kind"] == kindOwner {
			role, gate = "owner", cmp.Or(f["needed-by"], f["when"])
		}
		cells := []string{f["id"], f["title"], role, cmp.Or(f["needs"], "—"), cmp.Or(gate, "—"), f["risk"], f["status"],
			f["branch"]}
		b.WriteString("| " + strings.Join(cells, " | ") + " |\n")
	}
	_, err := io.WriteString(out, b.String())
	return err
}

// drive writes the review queue, high-risk first and then in the plan's order, and what is in progress or blocked.
func drive(out io.Writer, p *Plan, asJSON bool) error {
	queue := p.Sorted(func(t Ticket) bool { return t.status() == reviewMe })
	slices.SortStableFunc(queue, func(a, b Ticket) int {
		return boolRank(b.Fields["risk"] == riskHigh) - boolRank(a.Fields["risk"] == riskHigh)
	})
	parts := []struct {
		Name    string
		Tickets []Ticket
	}{
		{"Review queue", queue},
		{"In progress", p.Sorted(func(t Ticket) bool { return t.status() == inProgress })},
		{"Blocked", p.Sorted(func(t Ticket) bool { return t.status() == blocked })},
	}
	if asJSON {
		doc := map[string][]map[string]string{}
		for _, part := range parts {
			doc[part.Name] = []map[string]string{}
			for _, t := range part.Tickets {
				doc[part.Name] = append(doc[part.Name], t.Fields)
			}
		}
		return writeJSON(out, doc)
	}
	for _, part := range parts {
		if _, err := fmt.Fprintf(out, "## %s (%d)\n\n", part.Name, len(part.Tickets)); err != nil {
			return err
		}
		if err := table(out, part.Tickets, false); err != nil {
			return err
		}
		if _, err := fmt.Fprintln(out); err != nil {
			return err
		}
	}
	return nil
}

func boolRank(b bool) int {
	if b {
		return 1
	}
	return 0
}

// tally counts a group's tickets by status. Dropped tickets are counted apart, outside Total.
type tally struct {
	Group                                                     string
	Total, Done, ReviewMe, InProgress, Blocked, Todo, Dropped int
	OpenedLater                                               int `json:",omitempty"`
}

func (c *tally) add(t Ticket) {
	switch t.status() {
	case dropped:
		c.Dropped++
		return
	case done:
		c.Done++
	case reviewMe:
		c.ReviewMe++
	case inProgress:
		c.InProgress++
	case blocked:
		c.Blocked++
	default:
		c.Todo++
	}
	c.Total++
}

// progress writes, for each gate and then each sprint in the plan's order, how many tickets are done and how many
// are open by status; a sprint also counts the tickets opened after its first day, the scope it gained on the way.
func progress(out io.Writer, p *Plan, asJSON bool) error {
	work := p.Sorted(func(t Ticket) bool { return t.Fields["kind"] != kindOwner })
	var gates, sprints []*tally
	byName := func(list *[]*tally, name string) *tally {
		for _, c := range *list {
			if c.Group == name {
				return c
			}
		}
		*list = append(*list, &tally{Group: name})
		return (*list)[len(*list)-1]
	}
	first := map[string]string{}
	for _, t := range work {
		if s, o := t.Fields["sprint"], t.Fields["opened"]; o != "" && (first[s] == "" || o < first[s]) {
			first[s] = o
		}
	}
	for _, t := range work {
		for _, g := range t.gates() {
			byName(&gates, g).add(t)
		}
		c := byName(&sprints, "Sprint "+t.Fields["sprint"])
		c.add(t)
		if o := t.Fields["opened"]; o > first[t.Fields["sprint"]] && t.status() != dropped {
			c.OpenedLater++
		}
	}
	owners := len(p.Sorted(func(t Ticket) bool { return t.Fields["kind"] == kindOwner && !t.closed() }))
	if asJSON {
		return writeJSON(out, map[string]any{"gates": gates, "sprints": sprints, "openOwnerSteps": owners})
	}
	var b strings.Builder
	write := func(head string, list []*tally, later bool) {
		b.WriteString("| " + head + " | Done | Review-me | In progress | Blocked | To do | Dropped |")
		if later {
			b.WriteString(" Opened after its first day |")
		}
		b.WriteString("\n|" + strings.Repeat(" --- |", 7+boolRank(later)) + "\n")
		for _, c := range list {
			fmt.Fprintf(&b, "| %s | %d of %d | %d | %d | %d | %d | %d |", c.Group, c.Done, c.Total, c.ReviewMe,
				c.InProgress, c.Blocked, c.Todo, c.Dropped)
			if later {
				fmt.Fprintf(&b, " %d |", c.OpenedLater)
			}
			b.WriteString("\n")
		}
		b.WriteString("\n")
	}
	write("Gate", gates, false)
	write("Sprint", sprints, true)
	fmt.Fprintf(&b, "Open owner steps: %d (`mise run t list -owner`)\n", owners)
	_, err := io.WriteString(out, b.String())
	return err
}

func writeJSON(out io.Writer, v any) error {
	enc := json.NewEncoder(out)
	enc.SetIndent("", "  ")
	return enc.Encode(v)
}
