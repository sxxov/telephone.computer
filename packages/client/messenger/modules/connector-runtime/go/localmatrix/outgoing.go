package localmatrix

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"strings"
	"sync"

	"maunium.net/go/mautrix/id"
)

// MaxMediaNameUnits is the longest file name the read model carries, in
// UTF-16 units (NATIVE_FILE_NAME_MAX_LENGTH).
const MaxMediaNameUnits = 255

// Outgoing attachments (M8). To send a file, mautrix-whatsapp's conversion
// downloads it from the content URI of a Matrix event through the bridge bot
// (Intent.DownloadMedia). A send has no Matrix event, so the runtime holds the
// file's bytes in memory under a one-time handle for the length of one send and
// the bot serves them. The bytes never reach the database, a file or a log.
type outgoingFiles struct {
	mu   sync.Mutex
	held map[id.ContentURIString][]byte
}

// HoldOutgoing keeps data under a new content URI until release runs. The
// caller must not change data meanwhile.
func (connector *Connector) HoldOutgoing(data []byte) (uri id.ContentURIString, release func(), err error) {
	random := make([]byte, 24)
	if _, err := rand.Read(random); err != nil {
		return "", nil, fmt.Errorf("name outgoing file: %w", err)
	}
	uri = id.ContentURIString("mxc://" + ServerName + "/" + hex.EncodeToString(random))
	connector.outgoing.mu.Lock()
	defer connector.outgoing.mu.Unlock()
	if connector.outgoing.held == nil {
		connector.outgoing.held = make(map[id.ContentURIString][]byte)
	}
	connector.outgoing.held[uri] = data
	return uri, func() {
		connector.outgoing.mu.Lock()
		defer connector.outgoing.mu.Unlock()
		delete(connector.outgoing.held, uri)
	}, nil
}

func (connector *Connector) heldOutgoing(uri id.ContentURIString) ([]byte, bool) {
	connector.outgoing.mu.Lock()
	defer connector.outgoing.mu.Unlock()
	data, ok := connector.outgoing.held[uri]
	return data, ok
}

// boundName makes name valid UTF-8 and cuts it to at most units UTF-16 units
// without splitting a character, so the read model can always carry it.
func boundName(name string, units int) string {
	name = strings.ToValidUTF8(name, "")
	used := 0
	for index, char := range name {
		width := 1
		if char > 0xFFFF {
			width = 2
		}
		if used+width > units {
			return name[:index]
		}
		used += width
	}
	return name
}
