package localmatrix

import (
	"context"
	"database/sql"
	"testing"

	"maunium.net/go/mautrix/bridgev2/status"
)

// The observer hears each state after it is stored (M9).
func TestBridgeStatusObserverHearsEachStoredState(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", ":memory:?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	connector, err := NewConnector(store, "instagram")
	if err != nil {
		t.Fatal(err)
	}
	// With no observer the state is only stored.
	if err := connector.SendBridgeStatus(ctx, &status.BridgeState{StateEvent: status.StateConnecting, RemoteID: "100"}); err != nil {
		t.Fatal(err)
	}
	var heard []BridgeStatus
	connector.ObserveBridgeStatus(func(change BridgeStatus) { heard = append(heard, change) })
	for _, state := range []status.BridgeStateEvent{status.StateConnected, status.StateTransientDisconnect} {
		if err := connector.SendBridgeStatus(ctx, &status.BridgeState{StateEvent: state, RemoteID: "100"}); err != nil {
			t.Fatal(err)
		}
	}
	if len(heard) != 2 || heard[0] != (BridgeStatus{AccountID: "100", State: status.StateConnected}) || heard[1].State != status.StateTransientDisconnect {
		t.Fatalf("observer heard %+v", heard)
	}
	var stored int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_status WHERE kind = 'bridge' AND reference_id = '100'`).Scan(&stored); err != nil || stored != 3 {
		t.Fatalf("stored %d states, %v", stored, err)
	}
	// A state that could not be stored is not announced.
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if err := connector.SendBridgeStatus(ctx, &status.BridgeState{StateEvent: status.StateConnected, RemoteID: "100"}); err == nil || len(heard) != 2 {
		t.Fatalf("a state that was not stored was announced: %v, %d", err, len(heard))
	}
}
