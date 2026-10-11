package mobile

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

func contextTestRequest(connectionID, generation, accountID, chatAccount, network string) string {
	request := map[string]any{
		"version": 1, "connectionId": connectionID, "generation": generation,
		"accountId":       accountID,
		"chat":            map[string]string{"network": network, "accountId": chatAccount, "conversationId": "conversation"},
		"throughSequence": nil, "kind": "ids",
		"sources": []any{map[string]any{
			"chat":      map[string]string{"network": network, "accountId": chatAccount, "conversationId": "conversation"},
			"messageId": "message", "partId": "",
		}},
	}
	encoded, err := json.Marshal(request)
	if err != nil {
		panic(err)
	}
	return string(encoded)
}

func TestDecodeLocalContextQueryRejectsNonCanonicalAndUnknownJSON(t *testing.T) {
	connection, generation := strings.Repeat("a", 48), strings.Repeat("b", 48)
	valid := contextTestRequest(connection, generation, "account", "account", "whatsapp")
	for _, encoded := range []string{
		strings.TrimSuffix(valid, "}") + `,"unknown":true}`,
		valid + `{}`,
		strings.Replace(valid, `,"throughSequence":null`, ``, 1),
		strings.Replace(valid, `"throughSequence":null`, `"throughSequence":"01"`, 1),
		strings.Replace(valid, `"throughSequence":null`, `"throughSequence":"9223372036854775808"`, 1),
		strings.Replace(valid, `"messageId":"message"`, `"messageId":"message","realm":"foreign"`, 1),
		strings.Replace(valid, `"partId":""`, `"partId":null`, 1),
		strings.Replace(valid, `"messageId":"message"`, `"messageId":"message","revisionId":null`, 1),
		strings.Repeat(" ", maxLocalContextRequestBytes) + valid,
	} {
		if _, _, _, err := decodeLocalContextQuery(encoded); err == nil {
			t.Fatalf("invalid request accepted: %s", encoded)
		}
	}
	for _, sequence := range []string{"0", "9223372036854775807"} {
		encoded := strings.Replace(valid, `"throughSequence":null`, `"throughSequence":"`+sequence+`"`, 1)
		if _, _, _, err := decodeLocalContextQuery(encoded); err != nil {
			t.Fatalf("valid boundary sequence %s rejected: %v", sequence, err)
		}
	}
	if len(valid) >= maxLocalContextRequestBytes {
		t.Fatalf("fixture too large to test byte boundary: %d", len(valid))
	}
	boundary := valid + strings.Repeat(" ", maxLocalContextRequestBytes-len(valid))
	if _, _, _, err := decodeLocalContextQuery(boundary); err != nil {
		t.Fatalf("request at exact byte limit rejected: %v", err)
	}
}

func TestReadLocalContextRequiresOwnedLinkedAccountAndExactScope(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456789")
	valid := contextTestRequest(runtime.connectionID, runtime.generation, string(login.ID), string(login.ID), "whatsapp")
	if _, err := runtime.ReadLocalContext(runtime.connectionID, runtime.generation, "other-account", valid); err == nil {
		t.Fatal("request account mismatch was accepted")
	}
	if _, err := runtime.ReadLocalContext("foreign", runtime.generation, string(login.ID), valid); err == nil {
		t.Fatal("foreign handle was accepted")
	}
	if _, err := runtime.ReadLocalContext(runtime.connectionID, strings.Repeat("c", 48), string(login.ID), valid); err == nil {
		t.Fatal("stale generation was accepted")
	}
	if _, err := runtime.ReadLocalContext(runtime.connectionID, runtime.generation, "unlinked-account", contextTestRequest(runtime.connectionID, runtime.generation, "unlinked-account", "unlinked-account", "whatsapp")); err == nil {
		t.Fatal("unlinked account was accepted")
	}
	for _, request := range []string{
		contextTestRequest(runtime.connectionID, runtime.generation, string(login.ID), "other-account", "whatsapp"),
		contextTestRequest(runtime.connectionID, runtime.generation, string(login.ID), string(login.ID), "instagram"),
	} {
		encoded, err := runtime.ReadLocalContext(runtime.connectionID, runtime.generation, string(login.ID), request)
		if err != nil {
			t.Fatalf("exact handle with foreign chat scope: %v", err)
		}
		var response map[string]any
		if err := json.Unmarshal([]byte(encoded), &response); err != nil || response["status"] != "scope_mismatch" || response["items"] != nil {
			t.Fatalf("foreign chat scope response = %s, err=%v", encoded, err)
		}
	}
}

func TestReadLocalContextProjectsRequestedIDsInOrder(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456790")
	if _, err := runtime.store.SaveInbound(t.Context(), localmatrix.InboundMessage{
		Network: "whatsapp", AccountID: string(login.ID), PortalID: "conversation", ReceiverID: string(login.ID),
		MessageID: "message", SenderID: "peer", SourceTime: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC), Text: "hello",
	}); err != nil {
		t.Fatal(err)
	}
	request := contextTestRequest(runtime.connectionID, runtime.generation, string(login.ID), string(login.ID), "whatsapp")
	encoded, err := runtime.ReadLocalContext(runtime.connectionID, runtime.generation, string(login.ID), request)
	if err != nil {
		t.Fatal(err)
	}
	var response struct {
		Status string `json:"status"`
		Items  []struct {
			Status string `json:"status"`
			Row    struct {
				Text     string `json:"text"`
				Sequence string `json:"sequence"`
			} `json:"row"`
		} `json:"items"`
	}
	if err := json.Unmarshal([]byte(encoded), &response); err != nil {
		t.Fatal(err)
	}
	if response.Status != "ok" || len(response.Items) != 1 || response.Items[0].Status != "found" || response.Items[0].Row.Text != "hello" || response.Items[0].Row.Sequence != "1" {
		t.Fatalf("unexpected local context projection: %s", encoded)
	}
}

func TestEncodeLocalContextEnforcesResultBudget(t *testing.T) {
	chat := chatRef{Network: "whatsapp", AccountID: "account", ConversationID: "conversation"}
	scope := localContextScope{Version: 1, ConnectionID: strings.Repeat("a", 48), Generation: strings.Repeat("b", 48), AccountID: "account", Chat: chat}
	source := sourceRef{Chat: chat, MessageID: "message"}
	row := localmatrix.ContextRow{RowKind: "event", Message: localmatrix.LocalMessage{InboundMessage: localmatrix.InboundMessage{
		Network: "whatsapp", AccountID: "account", PortalID: "conversation", MessageID: "message", SenderID: "peer",
		SourceTime: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC), Text: strings.Repeat("x", maxLocalContextResultBytes),
	}}}
	idsInput := localContextIDsRequest{localContextScope: scope, Kind: "ids", Sources: []sourceRef{source}}
	idsResult := localmatrix.ContextIDsResult{Items: []localmatrix.ContextIDItem{{Requested: contextStoreSource(source), Status: "found", Row: &row}}}
	encoded, err := encodeLocalContext(scope, idsInput, idsResult)
	if err != nil {
		t.Fatal(err)
	}
	var idsResponse map[string]any
	if err := json.Unmarshal([]byte(encoded), &idsResponse); err != nil || idsResponse["status"] != "budget_exceeded" || idsResponse["items"] != nil {
		t.Fatalf("oversized IDs response = %s, err=%v", encoded, err)
	}

	neighborsInput := localContextNeighborsRequest{localContextScope: scope, Kind: "local_neighbors", Anchor: source, Direction: "after", Limit: 2}
	neighborsResult := localmatrix.ContextNeighborsResult{Rows: []localmatrix.ContextRow{row}}
	encoded, err = encodeLocalContext(scope, neighborsInput, neighborsResult)
	if err != nil {
		t.Fatal(err)
	}
	var neighborsResponse map[string]any
	if err := json.Unmarshal([]byte(encoded), &neighborsResponse); err != nil || neighborsResponse["status"] != "budget_exceeded" || neighborsResponse["rows"] != nil {
		t.Fatalf("first oversized neighbor response = %s, err=%v", encoded, err)
	}

	first := row
	first.Message.Text = "small"
	neighborsResult.Rows = []localmatrix.ContextRow{first, row}
	encoded, err = encodeLocalContext(scope, neighborsInput, neighborsResult)
	if err != nil {
		t.Fatal(err)
	}
	if len(encoded) > maxLocalContextResultBytes {
		t.Fatalf("byte-cut neighbor response exceeded bound: %d", len(encoded))
	}
	if err := json.Unmarshal([]byte(encoded), &neighborsResponse); err != nil || neighborsResponse["status"] != "ok" || len(neighborsResponse["rows"].([]any)) != 1 {
		t.Fatalf("neighbor continuation after byte cut = %s, err=%v", encoded, err)
	}
}

func TestReadLocalContextDeadlineIncludesRuntimeMutexWait(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	request := contextTestRequest(runtime.connectionID, runtime.generation, "account", "account", "whatsapp")
	started := make(chan struct{})
	finished := make(chan error, 1)
	runtime.mu.Lock()
	go func() {
		close(started)
		_, err := runtime.ReadLocalContext(runtime.connectionID, runtime.generation, "account", request)
		finished <- err
	}()
	<-started
	time.Sleep(5100 * time.Millisecond)
	runtime.mu.Unlock()
	if err := <-finished; err != context.DeadlineExceeded {
		t.Fatalf("deadline while waiting for runtime mutex = %v", err)
	}
}
