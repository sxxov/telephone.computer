// Package state serves StateService (RFC §7.8): the user-level state every device of a user shares, under a version
// that moves only when the state does. The writes that change a user's state move their version to now in the same
// transaction (server/spaces), so GetState reads the version and the state in one read transaction, and they agree.
// Which Spaces are paid for, and so what the server funds, changes with time alone too, as a paid period ends. So the
// DeriveETag is a digest of the whole answer, which changes with anything in it, a lapse or the caller's user id among
// it, whether or not a write bumped the version; and its max-age stops at the earliest end the answer counts. A GET
// whose If-None-Match names the ETag answers 304 Not Modified.
package state

import (
	"context"
	"database/sql"
	"encoding/hex"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/identity/session"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// MaxAge is the longest a device holds an answer before it asks again, when no paid period the answer counts ends
// sooner. A write that changes the state rings the device's doorbell (RFC §7.8), and an upload the server no longer
// funds is refused, which has the device ask again; this bounds how long a lost doorbell keeps a device from a change,
// at one read of a few rows per device that uploads, each time.
const MaxAge = 5 * time.Minute

// Service serves StateService.
type Service struct {
	control *database.File
}

// New returns the Service over control.
func New(control *database.File) *Service { return &Service{control: control} }

// GetState returns the caller's state at now under its ETag and max-age, or Not Modified to a GET whose
// If-None-Match names that ETag.
func (s *Service) GetState(ctx context.Context, _ apiv1server.GetStateRequest) (*apiv1.GetStateResponse, error) {
	user := session.ReadCaller(ctx).User
	call, _ := connect.CallInfoForHandlerContext(ctx)
	var res *apiv1.GetStateResponse
	err := s.control.Read(ctx, func(tx *sql.Tx) error {
		version, err := controldb.New(tx).ReadStateVersion(ctx, user)
		if errors.Is(err, sql.ErrNoRows) {
			version, err = 0, nil // nothing has changed the state since the user signed in
		}
		if err != nil {
			return err
		}
		view, err := authz.ReadSpaces(ctx, tx, user)
		if err != nil {
			return err
		}
		answer := &apiv1.GetStateResponse{
			StateVersion: uint64(version), UserId: user, Spaces: view.Spaces, Funded: view.Funded,
			Invitations: view.Invitations,
		}
		etag, err := DeriveETag(answer)
		if err != nil {
			return err
		}
		cache := formatCacheControl(view.At, view.Until)
		if call.HTTPMethod() == http.MethodGet && Matches(call.RequestHeader().Get("If-None-Match"), etag) {
			return connect.NewNotModifiedError(http.Header{"Etag": {etag}, "Cache-Control": {cache}})
		}
		res = answer
		call.ResponseHeader().Set("Etag", etag)
		call.ResponseHeader().Set("Cache-Control", cache)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return res, nil
}

// DeriveETag returns the entity tag of answer: the digest of its deterministic encoding, quoted. The answer holds the
// caller's user id, so no two users' answers share a tag, and anything that changes the answer changes its tag. The
// encoding is deterministic within a build, so a release that encodes an answer otherwise costs each device one full
// answer.
func DeriveETag(answer *apiv1.GetStateResponse) (string, error) {
	encoded, err := proto.MarshalOptions{Deterministic: true}.Marshal(answer)
	if err != nil {
		return "", err
	}
	return strconv.Quote(digest.Sum(digest.StateAnswer, hex.EncodeToString(encoded))), nil
}

// formatCacheControl keeps an answer out of every shared cache, and has a device hold it for MaxAge, or until until,
// the earliest end of a paid period, an invite or a link it counts, should that come sooner: in whole seconds rounded
// down, so never past it.
func formatCacheControl(now, until time.Time) string {
	age := MaxAge
	if !until.IsZero() {
		age = min(age, until.Sub(now))
	}
	return "private, max-age=" + strconv.FormatInt(int64(age/time.Second), 10)
}

// Matches reports whether the If-None-Match header value names etag, comparing weakly (RFC 9110 §13.1.2): a list of
// tags, any of which may be weak, or "*".
func Matches(ifNoneMatch, etag string) bool {
	for tag := range strings.SplitSeq(ifNoneMatch, ",") {
		tag = strings.TrimSpace(tag)
		if tag == "*" || strings.TrimPrefix(tag, "W/") == etag {
			return true
		}
	}
	return false
}
