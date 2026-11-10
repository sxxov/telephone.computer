# 0016 · tools/internal/reach finds where code can call a refused method

**Status.** Accepted (a) by the delivery lead in-session, 2026-11-10: one preparatory commit, so reach lands with
checkErrText as its first caller. **Author.** Mautrix engineer, for the delivery lead. **Ticket.** V2-02, part 2,
round 3 (A1, A2, C3, C4).

## Problem

Three rules repeat one walk, and only the refused method changes: checkErrText (logging/core.go), checkZerolog
(logging/zerolog.go) and checkMarkup (validateonce). Each finds three things:
- a selection of the method;
- a type argument whose method set has it;
- a conversion of such a value.

The second and third rules name their methods by string, against hand-written stubs. A rename of HTML.Scan would
leave checkMarkup refusing nothing, while every test stays green. The ruled fix promotes the walk and resolves each
method from the package actually reached. As one preparatory commit, that is about 440 changed lines:
- `reach.go`, about 135;
- its analysistest and its logtest.T run, about 70;
- its test data, about 100;
- checkErrText and errMethod converted, about 70;
- `reached` replaced in logging.go, about 20;
- the core rule's cases trimmed to one per kind, about 45.

## Proposal

Land the brief's shape as one preparatory commit:
- `reach.Imported(pkg, path)`;
- `reach.Method(pkg, path, typ, name)`, which fails when the package is reached but the method is missing;
- `reach.Uses(info, file, methods...)`, which yields each Use: its Kind (Selected, Instantiated or Converted), its
  node, the method, the type, and the place it goes to. Methods are matched by `Origin()` identity.

The cases move into reach's own analysistest. Each rule keeps one mark per kind, and its own must-fail run. The next
commit moves checkZerolog and checkMarkup onto reach, with `scope.CodeFile`. It removes about 150 lines, scans and
zerologMethods among them.

## If declined

- Split the commit: reach and its tests first (about 300 lines), then checkErrText converted (about 140).
- Or keep the three walks and fix A2 alone, resolving each rule's methods in place. That leaves A1 open.
