package mobile

import (
	"bytes"
	"context"
	"image/color"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/igconnector"
	"go.mau.fi/mautrix-meta/pkg/instameow/slidetypes"
	"go.mau.fi/mautrix-meta/pkg/messagix/table"
	"go.mau.fi/mautrix-meta/pkg/messagix/types"
	"go.mau.fi/mautrix-meta/pkg/metaid"
	"go.mau.fi/mautrix-meta/pkg/msgconv/mediadl"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"

	"telephone.computer/connector-runtime/localmatrix"
)

// Messenger and Instagram media (M3f). The message tests queue a message
// whose conversion is mautrix-meta's own (MsgConv.ToMatrix, fed the table and
// slide structs the sockets carry); the avatar tests give the ghost and the
// portal what mautrix-meta's wrapAvatar gives them (see metaAvatar). Media
// comes from a stand-in CDN. Not covered: the sockets, and mautrix-meta's own
// choice of the address in a contact or thread (wrapUserInfo, wrapChatInfo,
// handleSetThreadImage), which need a Lightspeed or Slide session; the real
// account check is the milestone's.

// metaCDN stands in for the CDN the pictures and voice notes come from.
type metaCDN struct {
	server *httptest.Server
	mu     sync.Mutex
	files  map[string][]byte
	served int
}

func startMetaCDN(t *testing.T) *metaCDN {
	t.Helper()
	cdn := &metaCDN{files: map[string][]byte{}}
	cdn.server = httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		cdn.mu.Lock()
		data, ok := cdn.files[request.URL.Path]
		if ok {
			cdn.served++
		}
		cdn.mu.Unlock()
		if !ok {
			http.NotFound(writer, request)
			return
		}
		_, _ = writer.Write(data)
	}))
	t.Cleanup(cdn.server.Close)
	return cdn
}

// put serves data under a signed address, as the CDN names its files.
func (cdn *metaCDN) put(name string, data []byte) string {
	cdn.mu.Lock()
	defer cdn.mu.Unlock()
	cdn.files["/v/"+name] = data
	return cdn.server.URL + "/v/" + name + "?oh=00_signature&oe=7fffffff"
}

func (cdn *metaCDN) fetches() int {
	cdn.mu.Lock()
	defer cdn.mu.Unlock()
	return cdn.served
}

// metaAvatar is what mautrix-meta's wrapAvatar returns for an address: the
// file name as the avatar ID and mediadl's download as Get, with no direct
// media handle. The function is not exported, so this is its two lines.
func metaAvatar(address string) *bridgev2.Avatar {
	parsed, _ := url.Parse(address)
	return &bridgev2.Avatar{
		ID:  networkid.AvatarID(path.Base(parsed.Path)),
		Get: func(ctx context.Context) ([]byte, error) { return mediadl.DownloadAvatar(ctx, address) },
	}
}

// metaConversion is the connector's conversion of one message.
type metaConversion func(ctx context.Context, portal *bridgev2.Portal, intent bridgev2.MatrixAPI) (*bridgev2.ConvertedMessage, error)

// metaSource is one of the two sources and how it converts the two messages.
type metaSource struct {
	network  string
	platform types.Platform
	image    func(runtime *Runtime, login *bridgev2.UserLogin, id, address string) metaConversion
	voice    func(runtime *Runtime, login *bridgev2.UserLogin, id, address string) metaConversion
}

func messengerConversion(runtime *Runtime, login *bridgev2.UserLogin, id string, attachment *table.LSInsertBlobAttachment) metaConversion {
	return func(ctx context.Context, portal *bridgev2.Portal, intent bridgev2.MatrixAPI) (*bridgev2.ConvertedMessage, error) {
		message := &table.WrappedMessage{
			LSInsertMessage: &table.LSInsertMessage{MessageId: id, TimestampMs: time.Now().UnixMilli()},
			BlobAttachments: []*table.LSInsertBlobAttachment{attachment},
		}
		return runtime.bridge.Network.(*connector.MetaConnector).MsgConv.ToMatrix(
			ctx, portal, nil, login, intent, metaid.MakeFBMessageID(id), message), nil
	}
}

func instagramConversion(runtime *Runtime, login *bridgev2.UserLogin, id string, content slidetypes.MessageContent) metaConversion {
	return func(ctx context.Context, portal *bridgev2.Portal, intent bridgev2.MatrixAPI) (*bridgev2.ConvertedMessage, error) {
		message := &slidetypes.Message{MessageID: id, Content: slidetypes.MessageContentWrapper{Content: content}}
		return runtime.bridge.Network.(*igconnector.IGConnector).MsgConv.ToMatrix(
			ctx, portal, nil, login, intent, metaid.MakeFBMessageID(id), message, true), nil
	}
}

var metaSources = []metaSource{
	{
		network: "facebook_messenger", platform: types.Facebook,
		image: func(runtime *Runtime, login *bridgev2.UserLogin, id, address string) metaConversion {
			return messengerConversion(runtime, login, id, &table.LSInsertBlobAttachment{
				AttachmentFbid: "9001", AttachmentType: table.AttachmentTypeImage,
				PreviewUrl: address, PreviewUrlMimeType: "image/png", PreviewWidth: 64, PreviewHeight: 32,
			})
		},
		voice: func(runtime *Runtime, login *bridgev2.UserLogin, id, address string) metaConversion {
			return messengerConversion(runtime, login, id, &table.LSInsertBlobAttachment{
				AttachmentFbid: "9002", AttachmentType: table.AttachmentTypeAudio,
				PlayableUrl: address, PlayableUrlMimeType: "audio/ogg", PlayableDurationMs: 3000,
			})
		},
	},
	{
		network: "instagram", platform: types.Instagram,
		image: func(runtime *Runtime, login *bridgev2.UserLogin, id, address string) metaConversion {
			return instagramConversion(runtime, login, id, &slidetypes.MessageContentImage{
				Attachments: []*slidetypes.Attachment{{AttachmentFBID: "9001", AttachmentCDNURL: address, PreviewWidth: 64, PreviewHeight: 32}},
			})
		},
		voice: func(runtime *Runtime, login *bridgev2.UserLogin, id, address string) metaConversion {
			return instagramConversion(runtime, login, id, &slidetypes.MessageContentAudio{
				AudioAttachments: []*slidetypes.AudioAttachment{{AttachmentFBID: "9002", AttachmentCDNURL: address, PlayableDurationMS: 3000}},
			})
		},
	},
}

func openMetaRuntime(t *testing.T, network string) (*Runtime, *mediaHints) {
	t.Helper()
	protected := filepath.Join(t.TempDir(), network+".db")
	if err := os.WriteFile(protected, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := openSource(network, protected)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := runtime.Close(); err != nil {
			t.Errorf("close %s runtime: %v", network, err)
		}
	})
	hints := &mediaHints{handles: make(chan string, 64), chats: make(chan struct{}, 1)}
	runtime.SetLocalChangeSink(hints)
	return runtime, hints
}

// linkMetaLogin links an account without connecting it: the tests feed the
// bridge what the connection would.
func linkMetaLogin(t *testing.T, runtime *Runtime, source metaSource, accountID string) *bridgev2.UserLogin {
	t.Helper()
	ctx := context.Background()
	owner, err := runtime.bridge.GetUserByMXID(ctx, localmatrix.OwnerID)
	if err != nil {
		t.Fatal(err)
	}
	login, err := owner.NewLogin(ctx, &database.UserLogin{
		ID: networkid.UserLoginID(accountID), Metadata: &metaid.UserLoginMetadata{Platform: source.platform},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return login
}

func TestMessengerAndInstagramPhotosAndVoiceNotesBecomeHandlesThatReadBackThroughTheBridge(t *testing.T) {
	for _, source := range metaSources {
		t.Run(source.network, func(t *testing.T) {
			cdn := startMetaCDN(t)
			runtime, hints := openMetaRuntime(t, source.network)
			accountID, portalID := "100000000001", "200000000001"
			login := linkMetaLogin(t, runtime, source, accountID)
			createPortalRoom(t, runtime, accountID, portalID)
			sender := metaid.MakeUserID(100000000002)
			ghost, err := runtime.bridge.GetGhostByID(context.Background(), sender)
			if err != nil {
				t.Fatal(err)
			}
			name := "Mei"
			ghost.UpdateInfo(context.Background(), &bridgev2.UserInfo{Name: &name})

			photo := drawPNG(t, color.RGBA{0xd9, 0x4f, 0x70, 0xff}, 64)
			voice := append([]byte("OggS"), bytes.Repeat([]byte{0x4f, 0x70}, 4096)...)
			key := networkid.PortalKey{ID: networkid.PortalID(portalID), Receiver: networkid.UserLoginID(accountID)}
			for index, message := range []struct {
				id      string
				convert metaConversion
			}{
				{"mid.$photo", source.image(runtime, login, "mid.$photo", cdn.put("photo.png", photo))},
				{"mid.$voice", source.voice(runtime, login, "mid.$voice", cdn.put("voice.ogg", voice))},
			} {
				login.QueueRemoteEvent(&simplevent.Message[struct{}]{
					EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventMessage, PortalKey: key, Sender: bridgev2.EventSender{Sender: sender},
						Timestamp: time.Now().Add(time.Duration(index) * time.Second)},
					ID: metaid.MakeFBMessageID(message.id),
					ConvertMessageFunc: func(ctx context.Context, portal *bridgev2.Portal, intent bridgev2.MatrixAPI, _ struct{}) (*bridgev2.ConvertedMessage, error) {
						return message.convert(ctx, portal, intent)
					},
				})
			}

			// Conversion fetched nothing: each is a handle with its kind.
			chatKey := localmatrix.ChatKey(source.network, accountID, portalID)
			timeline := eventually(t, "the two media messages", func() ([]timelineEvent, bool) {
				page := callNative[readTimelineResponse](t, runtime, "readTimeline", nativeRequest(t, runtime, map[string]any{"chatKey": chatKey, "limit": 10}))
				return page.Events, len(page.Events) == 2
			})
			if fetched := cdn.fetches(); fetched != 0 {
				t.Fatalf("conversion fetched %d media files", fetched)
			}
			voiceEvent, photoEvent := timeline[0], timeline[1]
			if photoEvent.Media == nil || photoEvent.MediaKind == nil || *photoEvent.MediaKind != "image" {
				t.Fatalf("photo message: %+v", photoEvent)
			}
			if voiceEvent.Media == nil || voiceEvent.MediaKind == nil || *voiceEvent.MediaKind != "voice" {
				t.Fatalf("voice note: %+v", voiceEvent)
			}
			expectMediaFile(t, runtime, hints, *photoEvent.Media, "image/png", photo)
			expectMediaFile(t, runtime, hints, *voiceEvent.Media, "audio/ogg", voice)
			if fetched := cdn.fetches(); fetched != 2 {
				t.Fatalf("the two reads fetched %d media files", fetched)
			}
		})
	}
}

func TestMessengerAndInstagramAvatarsBecomeHandlesThatReadBackAndUpdate(t *testing.T) {
	for _, source := range metaSources {
		t.Run(source.network, func(t *testing.T) {
			ctx := context.Background()
			cdn := startMetaCDN(t)
			runtime, hints := openMetaRuntime(t, source.network)
			accountID, portalID := "100000000011", "200000000011"
			login := linkMetaLogin(t, runtime, source, accountID)
			createPortalRoom(t, runtime, accountID, portalID)
			contactID := metaid.MakeUserID(100000000012)
			ghost, err := runtime.bridge.GetGhostByID(ctx, contactID)
			if err != nil {
				t.Fatal(err)
			}
			name := "Mei"
			ghost.UpdateInfo(ctx, &bridgev2.UserInfo{Name: &name})
			chatKey := localmatrix.ChatKey(source.network, accountID, portalID)
			// A chat lists once it holds a message.
			login.QueueRemoteEvent(&simplevent.Message[struct{}]{
				EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventMessage, Sender: bridgev2.EventSender{Sender: contactID}, Timestamp: time.Now(),
					PortalKey: networkid.PortalKey{ID: networkid.PortalID(portalID), Receiver: networkid.UserLoginID(accountID)}},
				ID: metaid.MakeFBMessageID("mid.$hello"),
				ConvertMessageFunc: func(context.Context, *bridgev2.Portal, bridgev2.MatrixAPI, struct{}) (*bridgev2.ConvertedMessage, error) {
					return &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{
						Type: event.EventMessage, Content: &event.MessageEventContent{MsgType: event.MsgText, Body: "hello"}}}}, nil
				},
			})

			contactAvatar := func() (string, bool) {
				profiles := callNative[getProfilesResponse](t, runtime, "getProfiles",
					nativeRequest(t, runtime, map[string]any{"refs": []string{string(contactID)}}))
				if len(profiles.Profiles) != 1 || profiles.Profiles[0].Avatar == nil {
					return "", false
				}
				return *profiles.Profiles[0].Avatar, true
			}
			groupAvatar := func() (string, bool) {
				for _, chat := range callNative[listChatsResponse](t, runtime, "listChats", nativeRequest(t, runtime, map[string]any{"limit": 10})).Chats {
					if chat.ChatKey == chatKey && chat.Avatar != nil {
						return *chat.Avatar, true
					}
				}
				return "", false
			}
			// The contact's picture arrives with the contact (syncGhost); the
			// group's with the thread's image (handleSetThreadImage).
			setContact := func(address string) { ghost.UpdateInfo(ctx, &bridgev2.UserInfo{Avatar: metaAvatar(address)}) }
			setGroup := func(address string) {
				login.QueueRemoteEvent(&simplevent.ChatInfoChange{
					EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventChatInfoChange,
						PortalKey: networkid.PortalKey{ID: networkid.PortalID(portalID), Receiver: networkid.UserLoginID(accountID)}},
					ChatInfoChange: &bridgev2.ChatInfoChange{ChatInfo: &bridgev2.ChatInfo{Avatar: metaAvatar(address)}},
				})
			}

			face := drawPNG(t, color.RGBA{0x20, 0x4d, 0x75, 0xff}, 48)
			setContact(cdn.put("face-1.png", face))
			faceHandle := eventually(t, "the contact's avatar", contactAvatar)
			expectMediaFile(t, runtime, hints, faceHandle, "image/png", face)
			crest := drawPNG(t, color.RGBA{0x3a, 0x7d, 0x44, 0xff}, 48)
			setGroup(cdn.put("crest-1.png", crest))
			crestHandle := eventually(t, "the group's avatar", groupAvatar)
			expectMediaFile(t, runtime, hints, crestHandle, "image/png", crest)

			// The pictures came once, when they changed; the app's reads, and a
			// refresh that names the same picture, fetch nothing.
			if fetched := cdn.fetches(); fetched != 2 {
				t.Fatalf("two avatars were fetched %d times", fetched)
			}
			setContact(cdn.put("face-1.png", face))
			expectMediaFile(t, runtime, hints, faceHandle, "image/png", face)
			if fetched := cdn.fetches(); fetched != 2 {
				t.Fatalf("a refresh of the same avatar and a second read fetched %d files in all", fetched)
			}

			// A new picture is a new handle, read back with the new bytes.
			newFace := drawPNG(t, color.RGBA{0xf2, 0xc1, 0x4e, 0xff}, 48)
			setContact(cdn.put("face-2.png", newFace))
			newFaceHandle := eventually(t, "the contact's new avatar", func() (string, bool) {
				handle, ok := contactAvatar()
				return handle, ok && handle != faceHandle
			})
			expectMediaFile(t, runtime, hints, newFaceHandle, "image/png", newFace)
			newCrest := drawPNG(t, color.RGBA{0x6b, 0xc4, 0xa6, 0xff}, 48)
			setGroup(cdn.put("crest-2.png", newCrest))
			newCrestHandle := eventually(t, "the group's new avatar", func() (string, bool) {
				handle, ok := groupAvatar()
				return handle, ok && handle != crestHandle
			})
			expectMediaFile(t, runtime, hints, newCrestHandle, "image/png", newCrest)
		})
	}
}
