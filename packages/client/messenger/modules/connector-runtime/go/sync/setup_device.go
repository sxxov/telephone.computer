package sync

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strconv"
	"strings"
	"unicode/utf8"
)

// The device fact: this phone is a registered device of the signed-in
// account (`POST /v2/devices`, which also confirms an existing one). It runs
// right after sign-in, before any chat app is linked, with the installation
// id the native module read from the keychain (as it reads the session).
//
// The account may revoke an installation, and a revoked installation stays
// revoked. The app used to forget its keychain id and register again under a
// fresh one. The service cannot write the keychain, and every network's
// service must end on the same device, so a revoked id has successors: the
// fresh ids derived from it by their depth. Each service tries them in order
// from the depth it recorded, so all of them converge on one device without
// asking each other, and a restart or a background run needs no app. Past
// deviceSuccessorMax refusals in one ensure the person signs in again.

// successorID is the installation id at depth: the keychain's id itself at
// depth 0, then ids derived from it, shaped like the app's own (a UUID).
func successorID(base string, depth int) string {
	if depth == 0 {
		return base
	}
	sum := sha256.Sum256([]byte(base + "\x00" + strconv.Itoa(depth)))
	id := sum[:16]
	id[6] = id[6]&0x0f | 0x40
	id[8] = id[8]&0x3f | 0x80
	text := hex.EncodeToString(id)
	return text[:8] + "-" + text[8:12] + "-" + text[12:16] + "-" + text[16:20] + "-" + text[20:]
}

// deviceModelMax is DEVICE_MODEL_MAX_LENGTH, which the API counts in UTF-16
// units; bytes are at least as many, so cutting at it in bytes is safe.
const deviceModelMax = 64

// deviceModel is the model the phone reports, trimmed and cut to the bound,
// or empty for none.
func deviceModel(model string) string {
	model = strings.TrimSpace(model)
	if len(model) > deviceModelMax {
		model = model[:deviceModelMax]
		for !utf8.ValidString(model) {
			model = model[:len(model)-1]
		}
		model = strings.TrimSpace(model)
	}
	return model
}

// ensureDevice registers this phone. It returns the answer kind that stops
// the service when the API gave one (unauthenticated or upgrade_required),
// in which case there is no result to write.
func (s *Service) ensureDevice(ctx context.Context, step int) (factResult, string, error) {
	base := s.cfg.Installation
	if base == "" {
		// The app has not made the installation id yet; a new start with it
		// is what changes that, so there is nothing to retry on a timer.
		return factResult{State: StateFailing, Code: codeInstallationMissing, Step: step}, "", nil
	}
	refused := ""
	for tried := 0; tried <= deviceSuccessorMax; tried++ {
		answered, err := s.api.registerDevice(ctx, successorID(base, step), deviceModel(s.cfg.DeviceModel))
		if err != nil {
			if ctx.Err() != nil {
				return factResult{}, "", ctx.Err()
			}
			code := codeRequestFailed
			if errors.Is(err, errUnsupported) {
				code = codeUnsupportedAnswer
			}
			s.log("sync.device_failed", Fields{"code": code})
			return factResult{State: StateFailing, Code: code, Failed: true, Step: step}, "", nil
		}
		switch answered.Kind {
		case "registered", "confirmed":
			s.log("sync.device_registered", Fields{"kind": answered.Kind, "index": step})
			return factResult{State: StateDone, Step: step}, "", nil
		case "device_revoked", "session_bound_to_other_device":
			refused = answered.Kind
			step++
			continue
		}
		if blocking(answered.Kind) != nil {
			return factResult{}, answered.Kind, nil
		}
		s.log("sync.device_failed", Fields{"code": codeUnsupportedAnswer})
		return factResult{State: StateFailing, Code: codeUnsupportedAnswer, Failed: true, Step: step}, "", nil
	}
	s.log("sync.device_refused", Fields{"kind": refused, "index": step})
	return factResult{State: StateNeedsUser, Code: refused, Step: step}, "", nil
}

// factDevice runs the device ensure when the fact is not done, or the API
// said the phone is not registered. A fact failing waits for its backoff, one
// that needs the person for a hard trigger (the app's hint, a new start).
func (s *Service) factDevice(ctx context.Context, p *setupPass) error {
	unauthenticated, upgrade, required, until := s.setup.gate.deviceWait()
	if unauthenticated || upgrade {
		return nil
	}
	row, found := p.rows[FactDeviceRegistered]
	if found && row.State == StateDone && !required && s.setup.deviceVerified.Load() {
		return nil
	}
	if found && !p.hard && ((row.State == StateFailing && millis(p.now) < row.NextAttemptAt) || row.State == StateNeedsUser) {
		if row.State == StateFailing {
			p.later(row.NextAttemptAt)
		}
		return nil
	}
	if found && row.State == StateDone && required {
		// The API asked: show that the phone is being registered again.
		if err := s.record(ctx, p, FactDeviceRegistered, factResult{State: StateWorking, Code: codeRegistrationNeeded, Step: row.Step}); err != nil {
			return err
		}
	}
	if required && !p.hard && millis(p.now) < until {
		// The API said the phone is not registered right after it was: wait out the backoff.
		p.later(until)
		return nil
	}
	result, kind, err := s.ensureDevice(ctx, row.Step)
	if err != nil {
		return err
	}
	if kind != "" {
		s.answerSeen(kind)
		return nil
	}
	if err := s.record(ctx, p, FactDeviceRegistered, result); err != nil {
		return err
	}
	if result.State == StateDone {
		s.setup.deviceVerified.Store(true)
		s.unblock()
	}
	return nil
}
