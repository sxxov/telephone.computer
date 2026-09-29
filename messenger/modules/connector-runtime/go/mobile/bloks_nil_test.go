package mobile

import (
	"context"
	"testing"

	"go.mau.fi/mautrix-meta/pkg/messagix/bloks"
)

func TestPinnedBloksEqPanicsOnNilTakeLastOperand(t *testing.T) {
	const expression = "(bk.action.f32.Eq (bk.action.core.TakeLast) null)"
	var root bloks.BloksScriptNode
	consumed, err := root.ParseAny(expression, 0)
	if err != nil || consumed != len(expression) {
		t.Fatalf("parse sanitized expression: consumed=%d err=%v", consumed, err)
	}
	call, ok := root.Content.(*bloks.BloksScriptFuncall)
	if !ok || call.Function != "bk.action.f32.Eq" || len(call.Args) != 2 {
		t.Fatalf("unexpected parsed root: %#v", root.Content)
	}
	firstOperand, ok := call.Args[0].Content.(*bloks.BloksScriptFuncall)
	if !ok || firstOperand.Function != "bk.action.core.TakeLast" || len(firstOperand.Args) != 0 {
		t.Fatalf("unexpected first operand: %#v", call.Args[0].Content)
	}

	interpreter := &bloks.Interpreter{}
	ctx := context.Background()
	first, err := interpreter.Evaluate(ctx, &call.Args[0])
	if err != nil || first != nil {
		t.Fatalf("zero-argument TakeLast result: literal=%v err=%v, want nil literal without error", first, err)
	}

	defer func() {
		if recovered := recover(); recovered == nil {
			t.Fatal("Eq with the nil TakeLast operand did not reproduce the pinned evaluator panic")
		}
	}()
	_, _ = interpreter.Evaluate(ctx, &root)
}
