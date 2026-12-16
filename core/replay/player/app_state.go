package player

import (
	"context"
	"errors"
	"fmt"
	"time"

	"go.mau.fi/util/random"
	"go.mau.fi/whatsmeow/appstate"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waServerSync"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"
	"google.golang.org/protobuf/proto"
)

const (
	appStateKeyIDLength    = 6
	appStateStanzaIDLength = 16
)

// appState holds a phone's sync key and the encrypted patch history of each collection. Phone.mu guards it.
type appState struct {
	key     *waE2E.AppStateSyncKey
	proc    *appstate.Processor
	patches map[appstate.WAPatchName][]waBinary.Node
}

// ShareAppStateKey sends the phone's key to its companion as a Signal-encrypted peer message. Whatsmeow saves the key
// and fetches the initial versions before later notifications bring incremental patches.
func (s *Server) ShareAppStateKey(to types.JID) error {
	companion, transport := s.findCompanionSocket(to)
	if transport == nil {
		return errors.New("the linked companion has no active socket")
	}
	key, err := companion.phone.findAppStateKey()
	if err != nil {
		return err
	}
	phone := companion.lid.ToNonAD()
	return s.ServePhoneMessage(to, &events.Message{
		Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: phone, Sender: phone, IsFromMe: true},
			ID: random.String(appStateStanzaIDLength), Timestamp: time.Now(), Type: "text", Category: "peer"},
		RawMessage: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
			Type:                 waE2E.ProtocolMessage_APP_STATE_SYNC_KEY_SHARE.Enum(),
			AppStateSyncKeyShare: &waE2E.AppStateSyncKeyShare{Keys: []*waE2E.AppStateSyncKey{key}},
		}},
	})
}

// FindAppStateKey is the sync key of the phone of the companion that is to, made on first use: what a replay shares in
// place of a recorded key share's, since no recorded byte is key material.
func (s *Server) FindAppStateKey(to types.JID) (*waE2E.AppStateSyncKey, error) {
	s.mu.Lock()
	companion := s.companions[to]
	s.mu.Unlock()
	if companion == nil {
		return nil, errors.New("the player linked no such companion")
	}
	return companion.phone.findAppStateKey()
}

// ServeRecordedAppStateKeyShare serves line, a recorded app-state key share, to to with the player's key in place of each
// recorded one, and returns what it served. The recorded fingerprint and time stay, as the share recorded them: only
// the key's id and data are the player's, since no recorded byte is key material.
func (s *Server) ServeRecordedAppStateKeyShare(to types.JID, line *events.Message) (*events.Message, error) {
	key, err := s.FindAppStateKey(to)
	if err != nil {
		return nil, err
	}
	served := *line
	served.Message, served.RawMessage = proto.CloneOf(line.Message), proto.CloneOf(line.RawMessage)
	for _, msg := range []*waE2E.Message{served.Message, served.RawMessage} {
		for _, shared := range msg.GetProtocolMessage().GetAppStateSyncKeyShare().GetKeys() {
			shared.KeyID.KeyID, shared.KeyData.KeyData = key.GetKeyID().GetKeyID(), key.GetKeyData().GetKeyData()
		}
	}
	return &served, s.ServePhoneMessage(to, &served)
}

func (p *Phone) findAppStateKey() (*waE2E.AppStateSyncKey, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.appState != nil {
		return p.appState.key, nil
	}
	ctx := p.server.ctx
	id, data, at := random.Bytes(appStateKeyIDLength), random.Bytes(pairingKeyLength), time.Now().UnixMilli()
	fingerprint := &waE2E.AppStateSyncKeyFingerprint{RawID: proto.Uint32(1)}
	fingerprintBytes, err := proto.Marshal(fingerprint)
	if err != nil {
		return nil, err
	}
	if err := p.store.AppStateKeys.PutAppStateSyncKey(ctx, id, store.AppStateSyncKey{
		Data: data, Timestamp: at, Fingerprint: fingerprintBytes,
	}); err != nil {
		return nil, err
	}
	state := &appState{
		key: &waE2E.AppStateSyncKey{
			KeyID:   &waE2E.AppStateSyncKeyId{KeyID: id},
			KeyData: &waE2E.AppStateSyncKeyData{KeyData: data, Timestamp: &at, Fingerprint: fingerprint},
		},
		proc:    appstate.NewProcessor(p.store, waLog.Noop),
		patches: make(map[appstate.WAPatchName][]waBinary.Node),
	}
	// Start with empty collections at a nonzero version so the recorded mutations are incremental updates.
	for _, name := range appstate.AllPatchNames {
		if _, err := state.append(ctx, appstate.PatchInfo{Type: name}); err != nil {
			return nil, err
		}
	}
	p.appState = state
	return state.key, nil
}

// ServeAppState adds the line's mutation to the phone's collection and tells the companion to fetch the update.
func (s *Server) ServeAppState(to types.JID, event *events.AppState) error {
	patch, err := buildAppStatePatch(event)
	if err != nil {
		return err
	}
	companion, transport := s.findCompanionSocket(to)
	if transport == nil {
		return errors.New("the linked companion has no active socket")
	}
	phone := companion.phone
	phone.mu.Lock()
	if phone.appState == nil {
		phone.mu.Unlock()
		return errors.New("the phone has no app-state sync key")
	}
	version, err := phone.appState.append(s.ctx, patch)
	phone.mu.Unlock()
	if err != nil {
		return err
	}
	return transport.write(waBinary.Node{Tag: "notification",
		Attrs: waBinary.Attrs{"from": types.ServerJID, "id": random.String(appStateStanzaIDLength), "t": formatNow(),
			"type": "server_sync"},
		Content: []waBinary.Node{{Tag: "collection", Attrs: waBinary.Attrs{"name": string(patch.Type), "version": version}}},
	})
}

// buildAppStatePatch uses whatsmeow's builders for the collection and mutation version. Each line has one mutation,
// including an archive: any accompanying unpin has its own line. Keep the entire recorded protobuf and its index.
func buildAppStatePatch(event *events.AppState) (appstate.PatchInfo, error) {
	if len(event.Index) == 0 || event.SyncActionValue == nil {
		return appstate.PatchInfo{}, errors.New("expected an app-state mutation with an index and an action")
	}
	// A chat's state is indexed by the chat. A delete for me also names the message, whether the user sent it, and
	// its sender in a group; whatsmeow drops one whose index is short without a word, so the player refuses it.
	length := 2
	if event.Index[0] == appstate.IndexDeleteMessageForMe {
		length = 5
	}
	if len(event.Index) != length {
		return appstate.PatchInfo{}, fmt.Errorf("expected %d index parts for a %q mutation", length, event.Index[0])
	}
	chat, err := types.ParseJID(event.Index[1])
	if err != nil {
		return appstate.PatchInfo{}, err
	}
	var patch appstate.PatchInfo
	switch event.Index[0] {
	case appstate.IndexPin:
		patch = appstate.BuildPin(chat, event.GetPinAction().GetPinned())
	case appstate.IndexArchive:
		patch = appstate.BuildArchive(chat, event.GetArchiveChatAction().GetArchived(), time.Time{}, nil)
	case appstate.IndexMute:
		patch = appstate.BuildMuteAbs(chat, event.GetMuteAction().GetMuted(), nil)
	case appstate.IndexMarkChatAsRead:
		patch = appstate.BuildMarkChatAsRead(chat, event.GetMarkChatAsReadAction().GetRead(), time.Time{}, nil)
	case appstate.IndexLock:
		// Whatsmeow has no builder for a lock. Its handler emits the generic AppState event for this index.
		patch = appstate.PatchInfo{Type: appstate.WAPatchRegularLow, Mutations: []appstate.MutationInfo{{Version: 1}}}
	case appstate.IndexDeleteMessageForMe:
		// Whatsmeow has no builder for a delete for me either. The collection and version are WhatsApp's, as Baileys'
		// chatModificationToAppPatch sends them.
		patch = appstate.PatchInfo{Type: appstate.WAPatchRegularHigh, Mutations: []appstate.MutationInfo{{Version: 3}}}
	default:
		return appstate.PatchInfo{}, fmt.Errorf("unsupported app-state mutation %q", event.Index[0])
	}
	patch.Timestamp = time.UnixMilli(event.GetTimestamp())
	patch.Mutations = patch.Mutations[:1]
	patch.Mutations[0].Index = event.Index
	patch.Mutations[0].Value = proto.CloneOf(event.SyncActionValue)
	return patch, nil
}

// append uses the same processor to read back the new patch and advance the phone's stored hash, version and
// mutation MACs. The server numbers the encoded patch before either the phone or the companion applies it.
func (a *appState) append(ctx context.Context, patch appstate.PatchInfo) (uint64, error) {
	version, hash, err := a.proc.Store.AppState.GetAppStateVersion(ctx, string(patch.Type))
	if err != nil {
		return 0, err
	}
	state := appstate.HashState{Version: version, Hash: hash}
	encoded, err := a.proc.EncodePatch(ctx, a.key.GetKeyID().GetKeyID(), state, patch)
	if err != nil {
		return 0, err
	}
	var numbered waServerSync.SyncdPatch
	if err := proto.Unmarshal(encoded, &numbered); err != nil {
		return 0, err
	}
	numbered.Version = &waServerSync.SyncdVersion{Version: new(version + 1)}
	encoded, err = proto.Marshal(&numbered)
	if err != nil {
		return 0, err
	}
	list := &appstate.PatchList{Name: patch.Type, Patches: []*waServerSync.SyncdPatch{&numbered}}
	if _, _, err := a.proc.DecodePatches(ctx, list, state, true); err != nil {
		return 0, err
	}
	a.patches[patch.Type] = append(a.patches[patch.Type], waBinary.Node{Tag: "patch", Content: encoded})
	return numbered.GetVersion().GetVersion(), nil
}

func (s *Server) answerAppState(device types.JID, query *waBinary.Node, result waBinary.Node) waBinary.Node {
	collection, ok := query.GetOptionalChildByTag("sync", "collection")
	if !ok {
		return makeQueryError(result, "400", "bad-request")
	}
	attrs := collection.AttrGetter()
	name := attrs.String("name")
	from, _ := attrs.GetUint64("version", false)
	if !attrs.OK() {
		return makeQueryError(result, "400", "bad-request")
	}
	answer := waBinary.Node{Tag: "collection", Attrs: waBinary.Attrs{"name": name, "version": "1"}}
	s.mu.Lock()
	companion := s.companions[device]
	s.mu.Unlock()
	if companion != nil {
		phone := companion.phone
		phone.mu.Lock()
		defer phone.mu.Unlock()
		if phone.appState != nil {
			patches := phone.appState.patches[appstate.WAPatchName(name)]
			answer.Attrs["version"] = len(patches)
			if from < uint64(len(patches)) {
				answer.Content = []waBinary.Node{{Tag: "patches", Content: patches[from:]}}
			}
		}
	}
	result.Content = []waBinary.Node{{Tag: "sync", Content: []waBinary.Node{answer}}}
	return result
}
