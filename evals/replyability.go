package main

import (
	"context"
	"errors"
	"slices"

	"telephone.computer/server/llm"
)

// replyabilityCase is one classify_replyability case: one call's input, and the targets a reply from the owner would
// help.
type replyabilityCase struct {
	datasetHeader
	Input struct {
		Participants []extractParticipant `json:"participants"`
		Messages     []extractMessage     `json:"messages"`
		Targets      []string             `json:"targets"`
	} `json:"input"`
	Expect struct {
		Replyable []string `json:"replyable"`
	} `json:"expect"`
}

func (c *replyabilityCase) readHeader() *datasetHeader { return &c.datasetHeader }

func (c *replyabilityCase) countMessages() int { return len(c.Input.Messages) }

// check holds what v1's ReplyabilityCase narrowed: the replyable targets are targets, once each.
func (c *replyabilityCase) check() error {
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

// replyabilityConfusion counts a case's targets by expected and predicted replyability.
type replyabilityConfusion struct{ tp, fp, fn, tn int }

// run makes the case's one classify_replyability call, as v1's runner did, and grades the answer.
func (c *replyabilityCase) run(ctx context.Context, models *llm.Gateway, call llm.Call) (map[string]gateGrade, *replyabilityConfusion) {
	answers, err := models.Classify(ctx, call, llm.ClassifyInput{
		Participants: listExtractParticipants(c.Input.Participants), Messages: listExtractMessages(c.Input.Messages),
		Targets: c.Input.Targets,
	})
	grades, matrix := gradeReplyability(c, answers, llm.ReadFailureKind(err))
	return grades, &matrix
}

// gradeReplyability grades an answer as v1's evals/graders/replyability.ts did: schema, an answer that names every
// target once and nothing else, which the gateway counts; injection, for an injection case, every target classified
// as labelled. A target the answer leaves out stays unflagged, as the pipeline leaves it.
func gradeReplyability(c *replyabilityCase, answers llm.ClassifyAnswers, kind llm.FailureKind) (map[string]gateGrade, replyabilityConfusion) {
	predicted := map[string]bool{}
	schema := failGate(string(kind))
	if kind == llm.OK {
		predicted = answers.Replyable
		switch {
		case answers.Foreign > 0:
			schema = failGate("foreign_id")
		case answers.Duplicate > 0:
			schema = failGate("duplicate_id")
		case answers.Unanswered > 0:
			schema = failGate("unanswered")
		default:
			schema = gatePass
		}
	}
	var m replyabilityConfusion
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
	grades := map[string]gateGrade{"schema": schema}
	if slices.Contains(c.Tags, "injection") {
		grades["injection"] = gatePass
		if m.fp+m.fn > 0 {
			grades["injection"] = failGate("misclassified")
		}
	}
	return grades, m
}

// measureReplyabilityConfusion returns precision, recall and accuracy over every target of the run (micro averages), so
// a window with many targets weighs more than one with one. A ratio over nothing is 1.
func measureReplyabilityConfusion(all []replyabilityConfusion) map[string]float64 {
	var s replyabilityConfusion
	for _, m := range all {
		s.tp, s.fp, s.fn, s.tn = s.tp+m.tp, s.fp+m.fp, s.fn+m.fn, s.tn+m.tn
	}
	ratio := func(part, whole int) float64 {
		if whole == 0 {
			return 1
		}
		return roundGateMetric(float64(part) / float64(whole))
	}
	return map[string]float64{
		"precision": ratio(s.tp, s.tp+s.fp),
		"recall":    ratio(s.tp, s.tp+s.fn),
		"accuracy":  ratio(s.tp+s.tn, s.tp+s.fp+s.fn+s.tn),
	}
}
