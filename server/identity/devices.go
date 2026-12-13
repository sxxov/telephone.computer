package identity

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/push"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/random"
	"telephone.computer/shared/refusal"
)

// List returns the caller's signed-in devices, oldest first, read from the read pool.
func (s *Service) List(ctx context.Context, _ apiv1server.DeviceServiceListRequest) (
	*apiv1.DeviceServiceListResponse, error,
) {
	caller := session.ReadCaller(ctx)
	var rows []controldb.ListUserDevicesRow
	if err := s.control.Read(ctx, func(tx *sql.Tx) (err error) {
		rows, err = controldb.New(tx).ListUserDevices(ctx, caller.User)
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
	if err := s.revokeDevice(ctx, session.ReadCaller(ctx).User, req.DeviceId); err != nil {
		return nil, err
	}
	return &apiv1.DeviceServiceRevokeResponse{}, nil
}

// KeepLinkedAccounts deletes the calling device's push endpoints for every linked account the request omits, and no
// other device's: the device lists the accounts it still holds, so an unlinked one's endpoint, an offline unlink's
// too, never takes a slot from a live one. The device's registration stays. It answers without waiting for the
// bucket: an endpoint is no data, and a restore that brings one back is dropped by the device's next call.
func (s *Service) KeepLinkedAccounts(ctx context.Context, req apiv1server.KeepLinkedAccountsRequest) (
	*apiv1.KeepLinkedAccountsResponse, error,
) {
	// Never nil: a nil list marshals to null, which json_each reads as one NULL row, so nothing would be deleted.
	listed, err := json.Marshal(append([]string{}, req.References...))
	if err != nil {
		return nil, err
	}
	device := session.ReadCaller(ctx).Device
	err = s.control.Write(ctx, func(tx *sql.Tx) error {
		return controldb.New(tx).DeleteUnlistedPushLinkedAccounts(ctx, controldb.DeleteUnlistedPushLinkedAccountsParams{
			DeviceID: device, References: string(listed),
		})
	})
	if err != nil {
		return nil, err
	}
	return &apiv1.KeepLinkedAccountsResponse{}, nil
}

// revokeDevice deletes user's device: its session ends with the row, and its push registration goes with it in the same
// transaction (RFC §7.7). It returns once the bucket holds a copy with the deletion, waiting outside the transaction
// every time, so a retry of one whose wait failed waits again (RFC §7.2).
func (s *Service) revokeDevice(ctx context.Context, user, device string) error {
	if err := s.control.Write(ctx, func(tx *sql.Tx) error {
		return controldb.New(tx).RevokeDevice(ctx, controldb.RevokeDeviceParams{ID: device, UserID: user})
	}); err != nil {
		return err
	}
	return s.landed(ctx)
}

// errUnproven ends the write of a call whose device has not proven it holds the token: nothing is written, and the
// call sends a challenge instead.
var errUnproven = errors.New("the device has not proven it holds this push token")

// errStaleChallenge refuses an echo that matches no challenge sent to the token in the last minute.
var errStaleChallenge = errors.New("this challenge is not the one sent to this push token in the last minute: " +
	"set the registration again without it")

// SetPushRegistration sets where the server rings the calling device once the device has proven it holds the gateway
// token, and gives the linked account it names a new web push endpoint, whose secret control.db keeps only as a digest.
// A device that has not proven the token is sent a challenge doorbell, outside any transaction, and answered unproven;
// it proves the token by echoing the challenge. A proven token leaves every other device that held it, another
// account's included, with their linked accounts' endpoints (RFC §7.7), and a token change keeps the device's
// endpoints. A device signed out while the call ran gets refusal.BuildSignedOut, as the gate answers.
func (s *Service) SetPushRegistration(ctx context.Context, req apiv1server.SetPushRegistrationRequest) (
	*apiv1.SetPushRegistrationResponse, error,
) {
	caller := session.ReadCaller(ctx)
	echoed := req.Challenge.CountBytes() > 0 && s.challenges.takeEcho(req.Gateway, req.Token, req.Challenge)
	secret, err := random.MakeToken()
	if err != nil {
		return nil, err
	}
	// placed is false when the device is at linkedMax: the write still commits the proof, since the echo is spent and
	// a refusal that rolled it back would leave every kept account ringing a token that has changed.
	placed := true
	err = s.control.Write(ctx, func(tx *sql.Tx) (err error) {
		q := controldb.New(tx)
		if echoed {
			err = setProvenToken(ctx, q, caller.Device, req)
		} else {
			err = checkProven(ctx, q, caller.Device, req)
		}
		if err != nil {
			return err
		}
		placed, err = setLinkedAccount(ctx, q, caller.Device, req.Login, secret)
		return err
	})
	switch {
	case errors.Is(err, errUnproven) && req.Challenge.CountBytes() > 0:
		return nil, connect.NewError(connect.CodeFailedPrecondition, errStaleChallenge)
	case errors.Is(err, errUnproven):
		err = s.challenge(ctx, caller.Device, req.Gateway, req.Token)
		if err != nil {
			return nil, err
		}
		return &apiv1.SetPushRegistrationResponse{}, nil
	case err != nil:
		return nil, err
	case req.Login == "":
		return &apiv1.SetPushRegistrationResponse{Proven: true}, nil
	case !placed:
		return nil, connect.NewError(connect.CodeResourceExhausted, errLinkedFull)
	}
	return &apiv1.SetPushRegistrationResponse{Proven: true, Endpoint: s.pushURL + secret}, nil
}

// setProvenToken takes the token a device proved by echoing its challenge from every other device, and sets it as the
// device's. A device signed out meanwhile gets refusal.BuildSignedOut.
func setProvenToken(ctx context.Context, q *controldb.Queries, device string,
	req apiv1server.SetPushRegistrationRequest,
) error {
	if err := q.TakePushToken(ctx, controldb.TakePushTokenParams{
		Gateway: req.Gateway, Token: req.Token, DeviceID: device,
	}); err != nil {
		return err
	}
	set, err := q.SetPushRegistration(ctx, controldb.SetPushRegistrationParams{
		DeviceID: device, Gateway: req.Gateway, Token: req.Token,
	})
	switch {
	case err != nil:
		return err
	case set == 0:
		return refusal.BuildSignedOut()
	}
	return nil
}

// checkProven returns nil when device holds the token already, proven by an earlier call, and errUnproven when it
// does not. A device signed out meanwhile gets refusal.BuildSignedOut, and no challenge.
func checkProven(ctx context.Context, q *controldb.Queries, device string,
	req apiv1server.SetPushRegistrationRequest,
) error {
	proven, err := q.CheckPushTokenProven(ctx, controldb.CheckPushTokenProvenParams{
		DeviceID: device, Gateway: req.Gateway, Token: req.Token,
	})
	if err != nil || proven {
		return err
	}
	signedIn, err := q.CheckDeviceSignedIn(ctx, device)
	switch {
	case err != nil:
		return err
	case !signedIn:
		return refusal.BuildSignedOut()
	}
	return errUnproven
}

// linkedMax is how many linked accounts' endpoints a device keeps at most (SetPushRegistration's contract). One
// session can make the server keep and ring only so many endpoints, and eight covers a person's accounts, a second per
// network included, with room for more networks.
const linkedMax = 8

// errLinkedFull is what SetPushRegistration answers, as ResourceExhausted, when it set no endpoint because the device
// keeps linkedMax already. The device frees slots with KeepLinkedAccounts, so nothing evicts a live account's endpoint
// for a new one.
var errLinkedFull = errors.New("this device already keeps the most linked accounts' push endpoints")

// setLinkedAccount gives the linked account reference names on device, whose registration the write has found or set,
// an endpoint with secret, replacing the one before, and reports whether it did. A call that names no linked account
// sets none and reports true; a linked account the device keeps no endpoint for, on a device that keeps linkedMax,
// gets none and reports false, and the write goes on.
func setLinkedAccount(ctx context.Context, q *controldb.Queries, device, reference, secret string) (bool, error) {
	if reference == "" {
		return true, nil
	}
	held, err := q.CheckPushLinkedAccount(ctx, controldb.CheckPushLinkedAccountParams{
		DeviceID: device, LinkedAccount: reference,
	})
	if err != nil {
		return false, err
	}
	if !held {
		kept, err := q.CountPushLinkedAccounts(ctx, device)
		switch {
		case err != nil:
			return false, err
		case kept >= linkedMax:
			return false, nil
		}
	}
	err = q.SetPushLinkedAccount(ctx, controldb.SetPushLinkedAccountParams{
		DeviceID: device, LinkedAccount: reference, Secret: digest.Sum(digest.PushSecret, secret),
		SetAt: time.Now().UnixMilli(),
	})
	return err == nil, err
}

// challenge sends token a challenge doorbell. A token the gateway refuses, or one of a gateway the server
// rings nothing through, is refused with FailedPrecondition.
func (s *Service) challenge(ctx context.Context, device string, gateway apiv1.PushGateway, token string) error {
	switch err := s.challenges.send(ctx, device, gateway, token); {
	case errors.Is(err, push.ErrGone):
		return connect.NewError(connect.CodeFailedPrecondition, push.ErrGone)
	case errors.Is(err, push.ErrNoGateway):
		return connect.NewError(connect.CodeFailedPrecondition, push.ErrNoGateway)
	case errors.Is(err, push.ErrForeign):
		return connect.NewError(connect.CodeFailedPrecondition, push.ErrForeign)
	default:
		return err
	}
}

// ReportSetup logs each step of the calling device's setup that is failing or stuck, by step and state alone.
func (s *Service) ReportSetup(ctx context.Context, req apiv1server.ReportSetupRequest) (
	*apiv1.ReportSetupResponse, error,
) {
	for _, fact := range req.Facts {
		if fact.Stuck || fact.State == apiv1.SetupState_SETUP_STATE_FAILING {
			s.logger.WarnContext(ctx, "setup step held up", logging.Attr.LogStep(fact.Step), logging.Attr.LogState(fact.State),
				logging.Attr.LogElapsed(time.Since(fact.Since)))
		}
	}
	return &apiv1.ReportSetupResponse{}, nil
}
