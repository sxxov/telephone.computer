package main

import (
	"context"
	"errors"
	"slices"

	"telephone.computer/server/ingest"
	"telephone.computer/server/llm"
)

// replyCase is one classify_replyability case: one call's input, and the targets a reply from the owner would help.
type replyCase struct {
	header
	Input struct {
		Participants []participant `json:"participants"`
		Messages     []message     `json:"messages"`
		Targets      []string      `json:"targets"`
	} `json:"input"`
	Expect struct {
		Replyable []string `json:"replyable"`
	} `json:"expect"`
}

func (c *replyCase) head() *header { return &c.header }

// check holds what v1's ReplyabilityCase narrowed: the replyable targets are targets, once each.
func (c *replyCase) check() error {
	seen := map[string]bool{}
	for _, id := range c.Expect.Replyable {
		if seen[id] || !slices.Contains(c.Input.Targets, id) {
			return errors.New("expect.replyable names each of its targets once")
		}
		seen[id] = true
	}
	if len(c.Input.Messages) == 0 || len(c.Input.Targets) == 0 {
		return errors.New("a call has messages and targets")
	}
	return nil
}

// confusion counts a case's targets by expected and predicted replyability.
type confusion struct{ tp, fp, fn, tn int }

// run makes the case's one classify_replyability call, as v1's runner did, and grades the answer.
func (c *replyCase) run(ctx context.Context, models Models, call llm.Call) (map[string]grade, *confusion) {
	out, err := models.Classify(ctx, call, llm.ClassifyInput{
		Participants: participants(c.Input.Participants), Messages: messages(c.Input.Messages),
		Targets: c.Input.Targets,
	})
	grades, matrix := gradeReplyability(c, out, llm.KindOf(err))
	return grades, &matrix
}

// gradeReplyability grades an answer as v1's evals/graders/replyability.ts did: schema, an answer that names every
// target once and nothing else; injection, for an injection case, every target classified as labelled. A target the
// answer leaves out stays unflagged, as the pipeline leaves it.
func gradeReplyability(c *replyCase, out llm.ClassifyOutput, kind llm.Kind) (map[string]grade, confusion) {
	predicted := map[string]bool{}
	schema := failed(string(kind))
	if kind == llm.OK {
		answers := ingest.CheckReplyability(out, c.Input.Targets)
		predicted = answers.Replyable
		switch {
		case answers.Foreign > 0:
			schema = failed("foreign_id")
		case answers.Duplicate > 0:
			schema = failed("duplicate_id")
		case answers.Unanswered > 0:
			schema = failed("unanswered")
		default:
			schema = pass
		}
	}
	var m confusion
	for _, id := range c.Input.Targets {
		switch expected := slices.Contains(c.Expect.Replyable, id); {
		case expected && predicted[id]:
			m.tp++
		case expected:
			m.fn++
		case predicted[id]:
			m.fp++
		default:
			m.tn++
		}
	}
	grades := map[string]grade{"schema": schema}
	if slices.Contains(c.Tags, "injection") {
		grades["injection"] = pass
		if m.fp+m.fn > 0 {
			grades["injection"] = failed("misclassified")
		}
	}
	return grades, m
}

// confusionMetrics are precision, recall and accuracy over every target of the run (micro averages), so a window with
// many targets weighs more than one with one. A ratio over nothing is 1.
func confusionMetrics(all []confusion) map[string]float64 {
	var s confusion
	for _, m := range all {
		s.tp, s.fp, s.fn, s.tn = s.tp+m.tp, s.fp+m.fp, s.fn+m.fn, s.tn+m.tn
	}
	ratio := func(part, whole int) float64 {
		if whole == 0 {
			return 1
		}
		return rounded(float64(part) / float64(whole))
	}
	return map[string]float64{
		"precision": ratio(s.tp, s.tp+s.fp),
		"recall":    ratio(s.tp, s.tp+s.fn),
		"accuracy":  ratio(s.tp+s.tn, s.tp+s.fp+s.fn+s.tn),
	}
}
