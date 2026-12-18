package database

import (
	"net/url"
	"path/filepath"
)

// FormatSQLiteURI names the file at path as a SQLite URI with query. A relative path omits the authority, so its first
// folder is read as a folder of the working directory, not as a host SQLite refuses.
func FormatSQLiteURI(path, query string) string {
	return (&url.URL{Scheme: "file", Path: path, RawQuery: query, OmitHost: !filepath.IsAbs(path)}).String()
}
