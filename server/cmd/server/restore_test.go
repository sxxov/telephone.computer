package main

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/server/config"
	"telephone.computer/server/harness/disk"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	"telephone.computer/shared/canon"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
)

const (
	deletedUser = "00000000-0000-4000-8000-0000000000d1"
	keptUser    = "00000000-0000-4000-8000-0000000000c1"
)

// prepareLostHost makes dir the data directory of a host about to be lost, and copies it into the replica in bucket:
// control.db, whose deletion log names deletedUser, and the tenant files of deletedUser, whose erasure had not reached
// the bucket, and of keptUser, each holding a row.
func prepareLostHost(ctx context.Context, dir, bucket string) error {
	v := disk.Volume{Users: []string{deletedUser, keptUser}, Deleted: []string{deletedUser}}
	if err := v.Build(ctx, dir); err != nil {
		return err
	}
	return replica.New(config.Replica{Dir: bucket}, dir, logging.New(io.Discard)).Sync(ctx)
}

// Access removed stays removed when the host is lost: an unassignment, then a revocation, each the last write before
// its host is lost, answers only once the bucket holds it, so the boot that restores the bucket on a new volume right
// after shows the chat unassigned, then refuses the revoked session. The passes on their schedule copy nothing
// meanwhile: each host is lost well within ControlEvery of its boot.
func TestRemovedAccessStaysRemovedWhenTheHostIsLost(t *testing.T) {
	t.Parallel()
	bucket := t.TempDir()
	dev := map[string]string{"DEV_SIGN_IN_KEY": sink.Sentinel}
	url, stop, err := boot(buildEnvironment(t.TempDir(), bucket, dev), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	sessions := make([]*http.Client, 3) // the phone's, the lost device's, and a spare one's
	for i := range sessions {
		req, err := signInDev("agent-1")
		if err != nil {
			t.Fatal(errors.Join(err, stop()))
		}
		res, err := apiv1connect.NewAuthServiceClient(http.DefaultClient, url).SignIn(t.Context(), req)
		if err != nil {
			t.Fatal(errors.Join(err, stop()))
		}
		sessions[i] = &http.Client{Transport: bearer{res.GetSessionToken()}}
	}
	phone, lost, spare := sessions[0], sessions[1], sessions[2]
	// revoke has the phone revoke the device whose session is held.
	revoke := func(url string, held *http.Client) error {
		listed, err := apiv1connect.NewDeviceServiceClient(held, url).List(t.Context(), &apiv1.DeviceServiceListRequest{})
		for _, d := range listed.GetDevices() {
			if d.GetCurrent() && err == nil {
				_, err = apiv1connect.NewDeviceServiceClient(phone, url).Revoke(t.Context(),
					&apiv1.DeviceServiceRevokeRequest{DeviceId: d.GetId()})
			}
		}
		return err
	}
	const id = "00000000-0000-4000-8000-0000000000a1"
	chat := canon.FormatChatKey("testnet", "linked", "a")
	_, err = apiv1connect.NewSpaceServiceClient(phone, url).Create(t.Context(), &apiv1.SpaceServiceCreateRequest{
		SpaceId: id, Name: "Agents", Plan: apiv1.Plan_PLAN_TEAM, Chats: &apiv1.Chats{Keys: []string{chat}},
	})
	// Revoking the spare device lands a copy holding the phone, the lost device and the Space with its chat.
	err = errors.Join(err, revoke(url, spare))
	if err == nil {
		_, err = apiv1connect.NewSpaceServiceClient(phone, url).Unassign(t.Context(), &apiv1.SpaceServiceUnassignRequest{
			SpaceId: id, Chats: &apiv1.Chats{Keys: []string{chat}},
		})
	}
	if err := errors.Join(err, stop()); err != nil {
		t.Fatal(err)
	}

	url, stop, err = boot(buildEnvironment(t.TempDir(), bucket, dev), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	got, err := apiv1connect.NewStateServiceClient(phone, url).GetState(t.Context(), &apiv1.GetStateRequest{})
	if err != nil || len(got.GetSpaces()) != 1 || len(got.GetSpaces()[0].GetChats()) != 0 {
		t.Errorf("after the first restore, GetState = %v, %v; want the Space without its chat", got, err)
	}
	if err := errors.Join(revoke(url, lost), stop()); err != nil {
		t.Fatal(err)
	}

	url, stop, err = boot(buildEnvironment(t.TempDir(), bucket, dev), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	_, err = apiv1connect.NewDeviceServiceClient(lost, url).List(t.Context(), &apiv1.DeviceServiceListRequest{})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Errorf("after the second restore, the revoked session = %v; want Unauthenticated", err)
	}
	if _, err := apiv1connect.NewDeviceServiceClient(phone, url).List(t.Context(),
		&apiv1.DeviceServiceListRequest{}); err != nil {
		t.Errorf("after the second restore, the phone's session = %v; want it live", err)
	}
}

// A boot that restored control.db refuses an ID token issued before it, whose nonce the lost host may have taken after
// its last copy, and so does the next boot on that volume; a server that never restored lets the same token sign in.
func TestABootThatRestoredRefusesTokensIssuedBeforeIt(t *testing.T) {
	t.Parallel()
	req, err := signInDev("agent-1") // issued now, before any boot below
	if err != nil {
		t.Fatal(err)
	}
	bucket := t.TempDir()
	if err := prepareLostHost(t.Context(), t.TempDir(), bucket); err != nil {
		t.Fatal(err)
	}
	dev := map[string]string{"DEV_SIGN_IN_KEY": sink.Sentinel}
	restored := t.TempDir()
	for _, boots := range []string{"the boot that restored", "the next boot on its volume"} {
		url, stop, err := boot(buildEnvironment(restored, bucket, dev), io.Discard)
		if err != nil {
			t.Fatal(err)
		}
		_, err = apiv1connect.NewAuthServiceClient(http.DefaultClient, url).SignIn(t.Context(), req)
		if connect.CodeOf(err) != connect.CodeUnauthenticated || !strings.Contains(err.Error(), oidc.ErrIssuedAt.Error()) {
			t.Errorf("%s: a token issued before the restore = %v; want Unauthenticated: %v", boots, err,
				oidc.ErrIssuedAt)
		}
		if err := stop(); err != nil {
			t.Fatal(err)
		}
	}
	url, stop, err := boot(buildEnvironment(t.TempDir(), t.TempDir(), dev), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	_, err = apiv1connect.NewAuthServiceClient(http.DefaultClient, url).SignIn(t.Context(), req)
	if err := errors.Join(err, stop()); err != nil {
		t.Errorf("the same token on a server that never restored = %v; want it signed in", err)
	}
}

// A boot on an empty volume restores the replica before it serves, and erases what it brought back of a deleted
// user, the copy in the bucket too, so a deleted account stays deleted however often the host is lost.
func TestABootOnANewVolumeRestoresAndKeepsDeletedUsersDeleted(t *testing.T) {
	t.Parallel()
	bucket := t.TempDir()
	if err := prepareLostHost(t.Context(), t.TempDir(), bucket); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	env := buildEnvironment(dir, bucket, nil)
	var log strings.Builder
	ctx, cancel := context.WithCancel(t.Context())
	addrs, done := make(chan net.Addr, 1), make(chan error, 1)
	go func() {
		done <- serve(ctx, env, logging.New(&log), func(a net.Addr) { addrs <- a })
	}()
	var addr net.Addr
	select {
	case addr = <-addrs:
	case err := <-done:
		t.Fatalf("boot failed: %v", err)
	}
	res, err := http.Get("http://" + addr.String() + "/healthz")
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(res.Body)
	if err != nil || res.Body.Close() != nil || res.StatusCode != http.StatusOK ||
		strings.Contains(string(body), "restored") || strings.Contains(string(body), "copying") {
		t.Errorf("healthz answered %d %q, %v; want 200 and no count of what was restored or copied", res.StatusCode,
			body, err)
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}

	tenants, err := store.ListTenantFiles(dir)
	if err != nil || !slices.Equal(tenants, []string{keptUser}) {
		t.Fatalf("the volume holds the tenant files of %q, %v; want %s's alone", tenants, err, keptUser)
	}
	if found, err := disk.ReadRows(t.Context(), store.FormatTenantFilePath(dir, keptUser)); err != nil ||
		!slices.Equal(found, []string{keptUser}) {
		t.Errorf("the restored tenant file holds %q, %v; want its row", found, err)
	}
	if _, err := os.Stat(filepath.Join(bucket, replica.FormatTenantKey(deletedUser))); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the deleted user's copy is still in the bucket: %v", err)
	}
	for _, want := range []string{`"msg":"restored","files":3`, `"erased":1}`} {
		if !strings.Contains(log.String(), want) {
			t.Errorf("the log does not say %s:\n%s", want, log.String())
		}
	}
}
