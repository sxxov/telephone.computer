package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/identity/idtoken"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
)

const (
	// Subject is the dev user's account at the dev provider: the dev client signs in as it to find the Space.
	Subject = "dev"
	// SpaceID is the dev user's Space, fixed so that seeding again finds it.
	SpaceID = "00000000-0000-4000-8000-0000000000de"
	// SpaceName is what the dev user sees the Space called.
	SpaceName = "Dev"
	// keyBytes is the key's randomness: HS256's, as long as its hash, which config.DevKeyBytesMin asks of a key's text.
	keyBytes = 32
)

// ensureKey makes a dev sign-in key at path, readable by its owner alone, unless a file is there already.
func ensureKey(path string) error {
	if _, err := os.Stat(path); !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	b := make([]byte, keyBytes)
	if _, err := rand.Read(b); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	_, err = f.WriteString(base64.RawURLEncoding.EncodeToString(b))
	return errors.Join(err, f.Close())
}

// seed signs the dev user in on the server at url through client, with a token signed with key as the dev client's
// are, gives them the Space, and signs the seeding device out. It says on out what the dev user holds, quoting no key,
// token or session.
func seed(ctx context.Context, client *http.Client, url string, key []byte, out io.Writer) error {
	nonce := rand.Text()
	token, err := idtoken.SignDev(key, Subject, nonce, time.Now())
	if err != nil {
		return err
	}
	signedIn, err := apiv1connect.NewAuthServiceClient(client, url).SignIn(ctx, &apiv1.SignInRequest{
		Provider: apiv1.Provider_PROVIDER_DEV, IdToken: token, Nonce: nonce,
		Device: &apiv1.DeviceDescription{Platform: apiv1.Platform_PLATFORM_MACOS, Model: "devseed"},
	})
	if err != nil {
		return fmt.Errorf("sign in as the dev user: %w", err)
	}
	as := func() context.Context {
		ctx, call := connect.NewClientContext(ctx)
		call.RequestHeader().Set("Authorization", "Bearer "+signedIn.GetSessionToken())
		return ctx
	}
	_, err = apiv1connect.NewSpaceServiceClient(client, url).Create(as(), &apiv1.SpaceServiceCreateRequest{
		SpaceId: SpaceID, Name: SpaceName, Plan: apiv1.Plan_PLAN_TEAM, SelectAll: true,
	})
	if err != nil {
		err = fmt.Errorf("create the dev user's Space: %w", err)
	}
	var state *apiv1.GetStateResponse
	if err == nil {
		state, err = apiv1connect.NewStateServiceClient(client, url).GetState(as(), &apiv1.GetStateRequest{})
	}
	if _, signOut := apiv1connect.NewAuthServiceClient(client, url).SignOut(as(), &apiv1.SignOutRequest{}); signOut != nil {
		err = errors.Join(err, fmt.Errorf("sign the seeding device out: %w", signOut))
	}
	if err != nil {
		return err
	}
	for _, s := range state.GetSpaces() {
		if s.GetId() == SpaceID {
			_, err = fmt.Fprintf(out, "the dev user %s holds the Space %s (%s): paid for %v, Select All %v\n",
				state.GetUserId(), s.GetName(), s.GetId(), s.GetEntitlement() != nil, s.GetSelectAll())
			return err
		}
	}
	return errors.New("the dev user's state holds no Space " + SpaceID)
}
