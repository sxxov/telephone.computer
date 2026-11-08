package llm

import (
	"bytes"
	"mime/multipart"
	"net/http"
)

// Form writes a request body in memory, as multipart.Writer does.
func Form(text string) ([]byte, error) {
	var out bytes.Buffer
	form := multipart.NewWriter(&out)
	if err := form.WriteField("text", text); err != nil {
		return nil, err
	}
	return out.Bytes(), form.Close()
}

// Parsed reads a multipart form, whose parts past the memory bound go to temporary files.
func Parsed(r *multipart.Reader, req *http.Request) {
	_, _ = r.ReadForm(1 << 20)          // want `\(\*mime/multipart.Reader\).ReadForm writes a file or opens a socket`
	_ = req.ParseMultipartForm(1 << 20) // want `\(\*net/http.Request\).ParseMultipartForm writes a file or opens a socket`
	_, _, _ = req.FormFile("file")      // want `\(\*net/http.Request\).FormFile writes a file or opens a socket`
	_ = req.FormValue("text")           // want `\(\*net/http.Request\).FormValue writes a file or opens a socket`
	_ = req.PostFormValue("text")       // want `\(\*net/http.Request\).PostFormValue writes a file or opens a socket`
	parse := req.ParseMultipartForm     // want `\(\*net/http.Request\).ParseMultipartForm writes a file or opens a socket`
	_ = parse
	_ = req.ParseForm() // a form without parts stays in memory
}
