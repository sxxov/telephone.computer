package sync

import "net/http"

// deviceFake is the fake API's device side (`POST /v2/devices`): the
// installation ids it registered, the ones it treats as revoked, and the
// failures it answers first.
type deviceFake struct {
	registered map[string]bool
	revoked    map[string]bool
	// bound is the installation the session is bound to once a phone
	// registered; a request for another one is refused.
	bound string
	// order and models are the installation ids and models received, in order.
	order  []string
	models []string
	// failures: the next requests fail with a 500 and no body.
	failures int
}

// registerDevice answers `POST /v2/devices`; serve holds the lock.
func (f *fakeAPI) registerDevice(w http.ResponseWriter, body map[string]any) {
	id, _ := body["installationId"].(string)
	model, _ := body["model"].(string)
	d := &f.device
	d.order = append(d.order, id)
	d.models = append(d.models, model)
	switch {
	case d.failures > 0:
		d.failures--
		dropConnection(w)
	case d.bound != "" && d.bound != id:
		f.answer(w, 409, map[string]any{"kind": "session_bound_to_other_device"})
	case d.revoked[id]:
		f.answer(w, 409, map[string]any{"kind": "device_revoked"})
	default:
		kind := "confirmed"
		if !d.registered[id] {
			kind = "registered"
		}
		if d.registered == nil {
			d.registered = map[string]bool{}
		}
		d.registered[id] = true
		d.bound = id
		f.unregisteredDevice = false
		f.answer(w, 200, map[string]any{"kind": kind, "deviceId": "device-" + id})
	}
}

// revokeInstallation makes the API refuse an installation id as revoked.
func (f *fakeAPI) revokeInstallation(id string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.device.revoked == nil {
		f.device.revoked = map[string]bool{}
	}
	f.device.revoked[id] = true
}

// deviceRequests are the installation ids `POST /v2/devices` received.
func (f *fakeAPI) deviceRequests() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.device.order...)
}

// dropConnection ends the request with no answer, as a lost network does.
func dropConnection(w http.ResponseWriter) {
	conn, _, err := w.(http.Hijacker).Hijack()
	if err == nil {
		_ = conn.Close()
	}
}
