package bridge

import (
	"encoding/base64"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"
)

// formatContentURI is the content URI of a network's media, which the network fetches on demand (bridgev2's direct
// media): its media id is the network's, in base64url, whose alphabet a media id allows.
func formatContentURI(media networkid.MediaID) id.ContentURIString {
	return id.ContentURI{Homeserver: IDServerName, FileID: base64.RawURLEncoding.EncodeToString(media)}.CUString()
}

// fileServer is the server part of the content URI of a file on this device that the user sends (formatFileURI), which
// no network's media (formatContentURI) shares.
const fileServer = "file." + IDServerName

// formatFileURI is the content URI of the file at path on this device, which the user sends: its path, in base64url.
func formatFileURI(path string) id.ContentURIString {
	return id.ContentURI{Homeserver: fileServer, FileID: encodeIDField(path)}.CUString()
}

// parseFileURI is the path of the file on this device a content URI names, or false.
func parseFileURI(uri id.ContentURIString) (string, bool) {
	b, ok := decodeContentURI(uri, fileServer)
	return string(b), ok
}

// parseMediaURI is the network media a content URI names, or false.
func parseMediaURI(uri id.ContentURIString) (networkid.MediaID, bool) {
	b, ok := decodeContentURI(uri, IDServerName)
	return networkid.MediaID(b), ok
}

// decodeContentURI is the id a content URI this side minted on server holds, or false for one minted on another
// server, or none: what formatFileURI and formatContentURI encode, each on a server of its own.
func decodeContentURI(uri id.ContentURIString, server string) ([]byte, bool) {
	parsed, err := uri.Parse()
	if err != nil || parsed.Homeserver != server {
		return nil, false
	}
	b, err := base64.RawURLEncoding.DecodeString(parsed.FileID)
	return b, err == nil && len(b) > 0
}
