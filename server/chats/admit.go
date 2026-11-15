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
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Each plan's memorised messages a period (BI-1, C134).
const (
	personalMessages = 50_000
	teamMessages     = 1_000_000
	companyMessages  = 5_000_000
	// enterpriseMessages is Company's until the owner names Enterprise's own: an operator provisions the plan, by
	// contact, and BI-1 gives it no number.
	enterpriseMessages = companyMessages
)

// quotas are each plan's messages a period.
var quotas = map[apiv1.Plan]int64{
	apiv1.Plan_PLAN_PERSONAL:   personalMessages,
	apiv1.Plan_PLAN_TEAM:       teamMessages,
	apiv1.Plan_PLAN_COMPANY:    companyMessages,
	apiv1.Plan_PLAN_ENTERPRISE: enterpriseMessages,
}

// Period is when the usage period holding at began, and when the next begins: a UTC month, until store periods arrive
// with billing (BI-4). A Space's usage is kept by its period's start.
func Period(at time.Time) (start, next time.Time) {
	y, m, _ := at.UTC().Date()
	start = time.Date(y, m, 1, 0, 0, 0, 0, time.UTC)
	return start, start.AddDate(0, 1, 0)
}

// flightKey names one window's run: its user's, never the key alone.
type flightKey struct{ user, window string }

// flight is one window's run, which every upload of it joins until it ends. outcome is set before done closes.
type flight struct {
	done    chan struct{}
	outcome outcome
}

// reservation is what an admitted window holds until its run ends: its funding Space's messages, unless its effects
// were applied already, and its bytes.
type reservation struct {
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
) (*flight, error) {
	key := flightKey{user, req.WindowKey}
	r := reservation{space: g.Space(), bytes: size(req)}
	if !applied {
		r.messages = int64(len(req.Messages))
	}
	start, next := Period(g.At())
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
			if used, quota, err = s.usage(ctx, g.Space(), start); err != nil {
				return nil, err
			}
		}
		f, made, err := s.reserve(key, r, seen, used, quota)
		switch {
		case errors.Is(err, errReadAgain):
			continue
		case errors.Is(err, ErrQuota):
			return nil, exhausted(ErrQuota, next.Sub(g.At()))
		case made:
			w := pipelined(user, req)
			w.Remember = remember
			go s.run(context.WithoutCancel(ctx), key, f, w, g, r)
		}
		return f, err
	}
}

// usage is the messages space funded in the period that began at start, and its plan's quota.
func (s *Service) usage(ctx context.Context, space string, start time.Time) (used, quota int64, err error) {
	err = s.control.Read(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		plan, err := q.SpacePlan(ctx, space)
		if err != nil {
			return err
		}
		quota = quotas[plan]
		used, err = q.SpaceUsage(ctx, controldb.SpaceUsageParams{SpaceID: space, Period: start.UnixMilli()})
		return err
	})
	return used, quota, err
}

// errReadAgain is reserve's when a run of the Space released its reservation since its usage was read.
var errReadAgain = errors.New("chats: the Space's usage changed since it was read")

// reserve joins the flight of key, or holds r and makes the flight, saying it made it, against used of quota, read
// while the Space's releases were seen. A refusal is ErrBusy's answer, ErrQuota itself for the caller to answer, or
// errReadAgain.
func (s *Service) reserve(key flightKey, r reservation, seen int, used, quota int64) (f *flight, made bool,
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
		return nil, false, exhausted(ErrBusy, busyRetry)
	case r.messages > 0 && used+s.reserved[r.space]+r.messages > quota:
		return nil, false, ErrQuota
	}
	s.reserved[r.space] += r.messages
	s.held += r.bytes
	f = &flight{done: make(chan struct{})}
	s.flights[key] = f
	return f, true, nil
}

// end ends f's run with o, and with begun, each set's passes begun once its commits returned, unless nil: it frees
// the run's reservation and its flight, keeps begun as the window's landing, then tells every upload waiting on it.
func (s *Service) end(key flightKey, f *flight, r reservation, o outcome, begun replica.Passes) {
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

// size is the content bytes the upload holds in memory: its texts, names and media.
func size(req apiv1server.UploadWindowRequest) int {
	n := 0
	for _, messages := range [][]apiv1server.WindowMessage{req.Messages, req.Context} {
		for _, m := range messages {
			for _, part := range m.Parts {
				n += part.Text.Len() + part.Media.Data.Len()
			}
		}
	}
	for _, p := range req.Participants {
		n += p.Name.Len()
	}
	return n
}
