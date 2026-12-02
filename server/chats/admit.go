package chats

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/replica"
	controldb "telephone.computer/server/store/control/gen"
)

// FindAdmitPeriod returns when the usage period holding at began, and when the next begins: a UTC month, until store
// periods arrive with billing (BI-4). A Space's usage is kept by its period's start.
func FindAdmitPeriod(at time.Time) (start, next time.Time) {
	y, m, _ := at.UTC().Date()
	start = time.Date(y, m, 1, 0, 0, 0, 0, time.UTC)
	return start, start.AddDate(0, 1, 0)
}

// admitFlightKey names one window's run: its user's, never the key alone.
type admitFlightKey struct{ user, window string }

// admitFlight is one window's run, which every upload of it joins until it ends. outcome is set before done closes.
type admitFlight struct {
	done    chan struct{}
	outcome outcome
}

// admitReservation is what an admitted window holds until its run ends: its funding Space's messages, unless its
// effects were applied already, and its bytes.
type admitReservation struct {
	space    string
	messages int64
	bytes    int
}

// admit joins the window's run in flight, or admits it, reserving its messages against the funding Space g names and
// its bytes against the budget, and starts its run. A window whose effects were applied already (applied) reserves no
// messages: making it again counts none. The Space's usage is read outside the lock, and admitted against only while
// no run of the Space has released its reservation since: a run counts its messages, then releases them, so a read
// begun before a commit and checked after its release would count them in neither, and is read again. remember, unless
// "", is the id of the one message a Remember asks the run to keep (ingest.Window's Remember).
func (s *Service) admit(ctx context.Context, user string, req apiv1server.UploadWindowRequest, remember string,
	g authz.Grant, applied bool,
) (*admitFlight, error) {
	key := admitFlightKey{user, req.WindowKey}
	r := admitReservation{space: g.Space(), bytes: measureSize(req)}
	if !applied {
		r.messages = int64(len(req.Messages))
	}
	start, next := FindAdmitPeriod(g.At())
	for {
		s.mu.Lock()
		f, seen := s.flights[key], s.released[g.Space()]
		s.mu.Unlock()
		if f != nil {
			return f, nil
		}
		var used, quota int64
		if !applied {
			var err error
			if used, quota, err = s.readUsage(ctx, g.Space(), start); err != nil {
				return nil, err
			}
		}
		f, made, err := s.reserve(key, r, seen, used, quota)
		switch {
		case errors.Is(err, errReadAgain):
			continue
		case errors.Is(err, ErrQuota):
			return nil, refuseExhausted(ErrQuota, next.Sub(g.At()))
		case made:
			w := buildWork(user, req)
			w.Remember = remember
			go s.run(context.WithoutCancel(ctx), key, f, w, g, r)
		}
		return f, err
	}
}

// readUsage reads the messages space funded in the period that began at start, and its plan's quota.
func (s *Service) readUsage(ctx context.Context, space string, start time.Time) (used, quota int64, err error) {
	err = s.control.Read(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		plan, err := q.ReadSpacePlan(ctx, space)
		if err != nil {
			return err
		}
		quota = plan.MonthlyMemorisedMessages()
		used, err = q.ReadSpaceUsage(ctx, controldb.ReadSpaceUsageParams{SpaceID: space, Period: start.UnixMilli()})
		return err
	})
	return used, quota, err
}

// errReadAgain is reserve's when a run of the Space released its reservation since its usage was read.
var errReadAgain = errors.New("chats: the Space's usage changed since it was read")

// reserve joins the flight of key, or holds r and makes the flight, saying it made it, against used of quota, read
// while the Space's releases were seen. A refusal is ErrBusy's answer, ErrQuota itself for the caller to answer, or
// errReadAgain.
func (s *Service) reserve(key admitFlightKey, r admitReservation, seen int, used, quota int64) (f *admitFlight, made bool,
	err error,
) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if f := s.flights[key]; f != nil {
		return f, false, nil
	}
	switch {
	case s.released[r.space] != seen:
		return nil, false, errReadAgain
	case s.held+r.bytes > bytesMax:
		return nil, false, refuseExhausted(ErrBusy, busyRetry)
	case r.messages > 0 && used+s.reserved[r.space]+r.messages > quota:
		return nil, false, ErrQuota
	}
	s.reserved[r.space] += r.messages
	s.held += r.bytes
	f = &admitFlight{done: make(chan struct{})}
	s.flights[key] = f
	return f, true, nil
}

// endAdmit ends f's run with o, and with begun, each set's passes begun once its commits returned, unless nil: it frees
// the run's reservation and its flight, keeps begun as the window's landing, then tells every upload waiting on it.
func (s *Service) endAdmit(key admitFlightKey, f *admitFlight, r admitReservation, o outcome, begun replica.Passes) {
	s.mu.Lock()
	if begun != nil {
		s.landings[key] = begun
	}
	s.reserved[r.space] -= r.messages
	if s.reserved[r.space] == 0 {
		delete(s.reserved, r.space)
	}
	s.released[r.space]++
	s.held -= r.bytes
	delete(s.flights, key)
	s.mu.Unlock()
	f.outcome = o
	close(f.done)
}

// measureSize measures the content bytes the upload holds in memory: its texts, names and media.
func measureSize(req apiv1server.UploadWindowRequest) int {
	n := 0
	for _, messages := range [][]apiv1server.WindowMessage{req.Messages, req.Context} {
		for _, m := range messages {
			for _, part := range m.Parts {
				n += part.Text.CountBytes() + part.Media.Data.CountBytes()
			}
		}
	}
	for _, p := range req.Participants {
		n += p.Name.CountBytes()
	}
	return n
}
