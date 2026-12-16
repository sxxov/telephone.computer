package player

import (
	"bytes"
	"compress/zlib"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	"go.mau.fi/util/random"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/util/cbcutil"
	"go.mau.fi/whatsmeow/util/hkdfutil"
	"google.golang.org/protobuf/proto"
)

// Media encryption as whatsmeow's download.go opens a file: the media key expands, under its type's name, into an
// AES-CBC IV, the cipher key and the MAC key, and the file is the ciphertext and the first bytes of its HMAC.
const (
	mediaKeyLength      = 32
	mediaKeysExpanded   = 112
	mediaHMACLength     = 10
	historyPathTemplate = "/v/t62.36145-24/history-%d"
)

// ExpireMedia has the media host refuse the file at directPath from now on, as WhatsApp does a blob it no longer keeps.
func (s *Server) ExpireMedia(directPath string) {
	path, _, _ := strings.Cut(directPath, "?")
	s.mu.Lock()
	defer s.mu.Unlock()
	s.gone[path] = true
}

// KeepMediaHistory keeps chunk, a chunk of the account's history the caller makes, on the media host, as the account's
// phone uploads one: compressed, then encrypted under a media key the player makes. It returns a copy of notice, the
// phone's notification of the chunk, with what names the blob set to the player's: its path, its key, its hashes and
// its length. The player gives a blob no handle.
func (s *Server) KeepMediaHistory(chunk *waHistorySync.HistorySync,
	notice *waE2E.HistorySyncNotification) (*waE2E.HistorySyncNotification, error) {
	plaintext, err := proto.Marshal(chunk)
	if err != nil {
		return nil, err
	}
	var compressed bytes.Buffer
	writer := zlib.NewWriter(&compressed)
	if _, err := writer.Write(plaintext); err != nil {
		return nil, err
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	key := random.Bytes(mediaKeyLength)
	expanded := hkdfutil.SHA256(key, nil, []byte(whatsmeow.MediaHistory), mediaKeysExpanded)
	iv, cipherKey, macKey := expanded[:16], expanded[16:48], expanded[48:80]
	ciphertext, err := cbcutil.Encrypt(cipherKey, iv, compressed.Bytes())
	if err != nil {
		return nil, err
	}
	mac := hmac.New(sha256.New, macKey)
	mac.Write(iv)
	mac.Write(ciphertext)
	file := append(ciphertext, mac.Sum(nil)[:mediaHMACLength]...)
	s.mu.Lock()
	s.uploads++
	path := fmt.Sprintf(historyPathTemplate, s.uploads)
	s.files[path] = file
	s.mediaKeys[path] = key
	s.mu.Unlock()
	plainSum, fileSum := sha256.Sum256(compressed.Bytes()), sha256.Sum256(file)
	kept := proto.CloneOf(notice)
	kept.DirectPath, kept.MediaKey = proto.String(path+"?ccb=11-4"), key
	kept.FileSHA256, kept.FileEncSHA256 = plainSum[:], fileSum[:]
	kept.FileLength, kept.EncHandle = proto.Uint64(uint64(compressed.Len())), nil
	return kept, nil
}

type mediaUpload struct {
	started chan struct{}
	release chan struct{}
}

// HoldNextMediaUpload lets a test observe an upload before the player answers it.
func (s *Server) HoldNextMediaUpload() (<-chan struct{}, func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	held := &mediaUpload{started: make(chan struct{}), release: make(chan struct{})}
	s.heldUpload = held
	return held.started, func() { close(held.release) }
}

// uploadMedia keeps an encrypted upload, and answers where whatsmeow downloads it from.
func (s *Server) uploadMedia(writer http.ResponseWriter, request *http.Request) {
	data, err := io.ReadAll(request.Body)
	if err != nil {
		http.Error(writer, err.Error(), http.StatusBadRequest)
		return
	}
	s.mu.Lock()
	held := s.heldUpload
	s.heldUpload = nil
	s.mu.Unlock()
	if held != nil {
		close(held.started)
		select {
		case <-held.release:
		case <-request.Context().Done():
			return
		}
	}
	s.mu.Lock()
	s.uploads++
	path := fmt.Sprintf("/v/t62.7118-24/upload-%d", s.uploads)
	s.files[path] = data
	s.mu.Unlock()
	directPath := path + "?ccb=11-4"
	answer := map[string]string{"url": "https://" + MediaHost + directPath, "direct_path": directPath}
	if err := json.NewEncoder(writer).Encode(answer); err != nil {
		s.reporter.ReportError("player: %v", err)
	}
}

// removeMedia deletes a kept file, as whatsmeow's DeleteMedia asks once it has taken a history blob: the request names
// the file by its path and its encrypted hash. Any other file is not found.
func (s *Server) removeMedia(writer http.ResponseWriter, request *http.Request) {
	query := request.URL.Query()
	path, err := base64.RawURLEncoding.DecodeString(query.Get("d_md"))
	if err != nil {
		http.Error(writer, err.Error(), http.StatusBadRequest)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	data, kept := s.files[string(path)]
	sum := sha256.Sum256(data)
	if !kept || query.Get("token") != base64.URLEncoding.EncodeToString(sum[:]) {
		http.NotFound(writer, request)
		return
	}
	delete(s.files, string(path))
}

// FailMedia has the media host fail the next times fetches of the file at directPath, as a server error (503) that a
// fetch later may not meet, before it serves the file again.
func (s *Server) FailMedia(directPath string, times int) {
	path, _, _ := strings.Cut(directPath, "?")
	s.mu.Lock()
	defer s.mu.Unlock()
	s.failing[path] = times
}

// CountMediaFetches is how many times a client has fetched the file at directPath from the media host.
func (s *Server) CountMediaFetches(directPath string) int {
	path, _, _ := strings.Cut(directPath, "?")
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.fetches[path]
}

// downloadMedia serves a kept file, a refused one as gone (410), one FailMedia fails as unavailable (503), and any
// other as not found.
func (s *Server) downloadMedia(writer http.ResponseWriter, request *http.Request) {
	s.mu.Lock()
	data, kept := s.files[request.URL.Path]
	gone := s.gone[request.URL.Path]
	s.fetches[request.URL.Path]++
	failing := s.failing[request.URL.Path] > 0
	if failing {
		s.failing[request.URL.Path]--
	}
	s.mu.Unlock()
	switch {
	case failing:
		http.Error(writer, "unavailable", http.StatusServiceUnavailable)
	case gone:
		http.Error(writer, "gone", http.StatusGone)
	case !kept:
		http.NotFound(writer, request)
	default:
		if _, err := writer.Write(data); err != nil {
			s.reporter.ReportError("player: %v", err)
		}
	}
}
