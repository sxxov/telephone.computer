package session

import (
	"context"
	"errors"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coresync "telephone.computer/core/sync"
	"telephone.computer/shared/logging"
)

// SignOut signs the device out on our server, once, then ends the session on the device (CloseSession) whatever our
// server answered, so a person who taps Sign out is never kept signed in: a sign-out our server never saw leaves a
// device row that the device list shows and can revoke. Our server's failure is logged by class; the session's end
// is the answer.
func (s *Service) SignOut(ctx context.Context, _ *corev1.SignOutRequest) (*corev1.SignOutResponse, error) {
	windows, err := s.loadSync()
	if err != nil {
		return nil, err
	}
	client, err := windows.LoadClient()
	if err != nil {
		return nil, err
	}
	if _, err := client.SignOut(ctx); err != nil && !errors.Is(err, coresync.ErrSignedOut) {
		s.log.WarnContext(ctx, "our server did not take the sign-out", logging.Attr.LogErrClass(err))
	}
	if err := windows.CloseSession(ctx); err != nil {
		return nil, err
	}
	return &corev1.SignOutResponse{}, nil
}
