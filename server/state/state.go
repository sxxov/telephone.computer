// Package state serves StateService (RFC §7.8): the user-level state every device of a user shares, under a version
// that moves only when the state does. The writes that change a user's state move their version to now in the same
// transaction (server/spaces), so GetState reads the version and the state in one read transaction, and they agree.
// A GET naming the current version as its ETag in If-None-Match answers 304 Not Modified after reading one row.
package state

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/identity/session"
	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sqltx"
)

// cacheControl keeps a user's state out of every shared cache, and has a client's cache ask again each time.
const cacheControl = "private, no-cache"

// Service serves StateService.
type Service struct {
	control *sqltx.File
}

// New returns the Service over control.
func New(control *sqltx.File) *Service { return &Service{control: control} }

// GetState returns the caller's state with its version as the ETag, or Not Modified to a GET whose If-None-Match
// names that version.
func (s *Service) GetState(ctx context.Context, _ apiv1server.GetStateRequest) (*apiv1.GetStateResponse, error) {
	user := session.CallerOf(ctx).User
	call, _ := connect.CallInfoForHandlerContext(ctx)
	var res *apiv1.GetStateResponse
	err := s.control.Read(ctx, func(tx *sql.Tx) error {
		version, err := controldb.New(tx).StateVersion(ctx, user)
		if errors.Is(err, sql.ErrNoRows) {
			version, err = 0, nil // nothing has changed the state since the user signed in
		}
		if err != nil {
			return err
		}
		etag := ETag(uint64(version))
		if call.HTTPMethod() == http.MethodGet && Matches(call.RequestHeader().Get("If-None-Match"), etag) {
			return connect.NewNotModifiedError(http.Header{"Etag": {etag}, "Cache-Control": {cacheControl}})
		}
		spaces, err := authz.Spaces(ctx, tx, user)
		if err != nil {
			return err
		}
		res = &apiv1.GetStateResponse{StateVersion: uint64(version), UserId: user, Spaces: spaces}
		call.ResponseHeader().Set("Etag", etag)
		call.ResponseHeader().Set("Cache-Control", cacheControl)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return res, nil
}

// ETag is the entity tag of the state at version: the version, quoted.
func ETag(version uint64) string { return strconv.Quote(strconv.FormatUint(version, 10)) }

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
