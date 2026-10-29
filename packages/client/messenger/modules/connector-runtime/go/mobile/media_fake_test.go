//go:build fakeconnector

package mobile

import (
	"bytes"
	"encoding/json"
	"image/png"
	"net/url"
	"os"
	"path/filepath"
	"testing"
)

// The fake source serves avatars and a photo through direct media (M3d), as
// WhatsApp does once the runtime turns it on, so the app's flows read them
// through the same bridge call.
func TestFakeConnectorServesAvatarsAndAPhotoThroughDirectMedia(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, fake := openFakeRuntime(t, path)
	hints := &mediaHints{handles: make(chan string, 16), chats: make(chan struct{}, 1)}
	runtime.SetLocalChangeSink(hints)
	accountID := pairFake(t, runtime, fake)
	chats := listFakeChats(t, runtime)
	falcon, aisha, mum := chats[0], chats[1], chats[2]
	if falcon.Avatar == nil || aisha.Avatar == nil || mum.Avatar != nil || *falcon.Avatar == *aisha.Avatar {
		t.Fatalf("avatars: Project Falcon %v, Aisha %v, Mum %v", falcon.Avatar, aisha.Avatar, mum.Avatar)
	}
	// The photo is Aisha's fifth message, with its caption; her newest is
	// still the question (her seventh message, handed over late, sits in the middle).
	events := readFakeTimeline(t, runtime, aisha.ChatKey)
	if len(events) != 7 || events[0].Text != "Can you book a table for four at 12:30?" {
		t.Fatalf("Aisha's timeline = %+v", events)
	}
	photo := events[1]
	if photo.Media == nil || photo.MediaKind == nil || *photo.MediaKind != "image" || photo.Text != "This one, by the station" ||
		photo.SenderID != "lid-201000000001" {
		t.Fatalf("photo message = %+v", photo)
	}
	for handle, size := range map[string]int{*falcon.Avatar: 96, *aisha.Avatar: 96, *photo.Media: 480} {
		response := readMediaBack(t, runtime, hints, handle)
		if response.State != mediaReady || response.Uri == nil || response.Mime == nil || *response.Mime != "image/png" {
			t.Fatalf("read %s: %+v", handle, response)
		}
		location, err := url.Parse(*response.Uri)
		if err != nil {
			t.Fatal(err)
		}
		data, err := os.ReadFile(location.Path)
		if err != nil {
			t.Fatal(err)
		}
		picture, err := png.Decode(bytes.NewReader(data))
		if err != nil || picture.Bounds().Dx() != size {
			t.Fatalf("picture of %s: %v, %v", handle, picture.Bounds(), err)
		}
	}
	// Aisha's profile carries the avatar her chat shows.
	request, _ := json.Marshal(getProfilesRequest{ConnectionID: runtime.connectionID, Generation: runtime.generation,
		Network: "whatsapp", Refs: []string{"lid-201000000001"}})
	people := callSend[getProfilesResponse](t, runtime, "getProfiles", string(request)).Profiles
	if len(people) != 1 || people[0].Avatar == nil || *people[0].Avatar != *aisha.Avatar || accountID == "" {
		t.Fatalf("Aisha's profile = %+v", people)
	}
}
