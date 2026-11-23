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
	parsed, err := uri.Parse()
	if err != nil || parsed.Homeserver != fileServer {
		return "", false
	}
	b, err := base64.RawURLEncoding.DecodeString(parsed.FileID)
	return string(b), err == nil && len(b) > 0
}

// parseMediaURI is the network media a content URI names, or false.
func parseMediaURI(uri id.ContentURIString) (networkid.MediaID, bool) {
	parsed, err := uri.Parse()
	if err != nil || parsed.Homeserver != IDServerName {
		return nil, false
	}
	b, err := base64.RawURLEncoding.DecodeString(parsed.FileID)
	return networkid.MediaID(b), err == nil && len(b) > 0
}
