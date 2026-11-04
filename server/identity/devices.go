package identity

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/logging"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// List returns the caller's signed-in devices, oldest first, read from the read pool.
func (s *Service) List(ctx context.Context, _ apiv1server.DeviceServiceListRequest) (
	*apiv1.DeviceServiceListResponse, error,
) {
	caller := session.CallerOf(ctx)
	var rows []controldb.UserDevicesRow
	if err := s.control.Read(ctx, func(tx *sql.Tx) (err error) {
		rows, err = controldb.New(tx).UserDevices(ctx, caller.User)
		return err
	}); err != nil {
		return nil, err
	}
	devices := make([]*apiv1.Device, 0, len(rows))
	for _, row := range rows {
		devices = append(devices, &apiv1.Device{
			Id:          row.ID,
			Description: &apiv1.DeviceDescription{Platform: row.Platform, Model: row.Model},
			SignedInAt:  timestamppb.New(time.UnixMilli(row.SignedInAt)),
			Current:     row.ID == caller.Device,
		})
	}
	return &apiv1.DeviceServiceListResponse{Devices: devices}, nil
}

// Revoke signs one of the caller's devices out, and answers once the bucket holds that. A device id that is not the
// caller's, or no longer is, changes nothing, and answers as one that was.
func (s *Service) Revoke(ctx context.Context, req apiv1server.DeviceServiceRevokeRequest) (
	*apiv1.DeviceServiceRevokeResponse, error,
) {
	if err := s.revoke(ctx, session.CallerOf(ctx).User, req.DeviceId); err != nil {
		return nil, err
	}
	return &apiv1.DeviceServiceRevokeResponse{}, nil
}

// revoke deletes user's device: its session ends with the row, and its push registration goes with it in the same
// transaction (RFC §7.7). It returns once the bucket holds a copy with the deletion, waiting outside the transaction
// every time, so a retry of one whose wait failed waits again (RFC §7.2).
func (s *Service) revoke(ctx context.Context, user, device string) error {
	if err := s.control.Write(ctx, func(tx *sql.Tx) error {
		return controldb.New(tx).RevokeDevice(ctx, controldb.RevokeDeviceParams{ID: device, UserID: user})
	}); err != nil {
		return err
	}
	return s.landed(ctx)
}

// errTokenElsewhere refuses a gateway token another user's device holds: whoever sends it may not hold the device, and
// the token may ring only one. The holder's sign-out frees it.
var errTokenElsewhere = errors.New("another account's device holds this push token: sign that account out on this " +
	"device, then set the registration again")

// SetPushRegistration sets where the server rings the calling device, and returns its new web push endpoint, whose
// secret control.db keeps only as a digest. The gateway token leaves the caller's other devices that held it, since it
// rings one device: the last to set it. Another user's device that holds it keeps it, and the call is refused with
// FailedPrecondition, changing nothing. A device signed out while the call ran gets session.NotSignedIn, as the gate
// answers.
func (s *Service) SetPushRegistration(ctx context.Context, req apiv1server.SetPushRegistrationRequest) (
	*apiv1.SetPushRegistrationResponse, error,
) {
	caller := session.CallerOf(ctx)
	secret, err := newToken()
	if err != nil {
		return nil, err
	}
	err = s.control.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		if err := q.ReleasePushToken(ctx, controldb.ReleasePushTokenParams{
			Gateway: req.Gateway, Token: req.Token, DeviceID: caller.Device, UserID: caller.User,
		}); err != nil {
			return err
		}
		held, err := q.PushTokenHeldElsewhere(ctx, controldb.PushTokenHeldElsewhereParams{
			Gateway: req.Gateway, Token: req.Token, DeviceID: caller.Device,
		})
		if err != nil {
			return err
		}
		if held {
			return connect.NewError(connect.CodeFailedPrecondition, errTokenElsewhere)
		}
		set, err := q.SetPushRegistration(ctx, controldb.SetPushRegistrationParams{
			Gateway: req.Gateway, Token: req.Token, Secret: digest.Sum(digest.PushSecret, secret), DeviceID: caller.Device,
		})
		if err != nil {
			return err
		}
		if set == 0 {
			return session.NotSignedIn()
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &apiv1.SetPushRegistrationResponse{Endpoint: s.pushURL + secret}, nil
}

// ReportSetup logs each step of the calling device's setup that is failing or stuck, by step and state alone.
func (s *Service) ReportSetup(ctx context.Context, req apiv1server.ReportSetupRequest) (
	*apiv1.ReportSetupResponse, error,
) {
	for _, fact := range req.Facts {
		if fact.Stuck || fact.State == apiv1.SetupState_SETUP_STATE_FAILING {
			s.logger.WarnContext(ctx, "setup step held up", logging.Attr.Step(fact.Step), logging.Attr.State(fact.State),
				logging.Attr.Elapsed(time.Since(fact.Since)))
		}
	}
	return &apiv1.ReportSetupResponse{}, nil
}
