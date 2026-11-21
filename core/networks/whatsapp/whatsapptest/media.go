package whatsapptest

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
)

// Expire has the media host refuse the file at directPath from now on, as WhatsApp does a blob it no longer keeps.
func (s *Server) Expire(directPath string) {
	path, _, _ := strings.Cut(directPath, "?")
	s.mu.Lock()
	defer s.mu.Unlock()
	s.gone[path] = true
}

// upload keeps an encrypted upload, and answers where whatsmeow downloads it from.
func (s *Server) upload(writer http.ResponseWriter, request *http.Request) {
	data, err := io.ReadAll(request.Body)
	if err != nil {
		http.Error(writer, err.Error(), http.StatusBadRequest)
		return
	}
	s.mu.Lock()
	s.uploads++
	path := fmt.Sprintf("/v/t62.7118-24/upload-%d", s.uploads)
	s.files[path] = data
	s.mu.Unlock()
	directPath := path + "?ccb=11-4"
	answer := map[string]string{"url": "https://" + MediaHost + directPath, "direct_path": directPath}
	if err := json.NewEncoder(writer).Encode(answer); err != nil {
		s.t.Errorf("whatsapptest: %v", err)
	}
}

// download serves a kept file, a refused one as gone (410), and any other as not found.
func (s *Server) download(writer http.ResponseWriter, request *http.Request) {
	s.mu.Lock()
	data, kept := s.files[request.URL.Path]
	gone := s.gone[request.URL.Path]
	s.mu.Unlock()
	switch {
	case gone:
		http.Error(writer, "gone", http.StatusGone)
	case !kept:
		http.NotFound(writer, request)
	default:
		if _, err := writer.Write(data); err != nil {
			s.t.Errorf("whatsapptest: %v", err)
		}
	}
}
