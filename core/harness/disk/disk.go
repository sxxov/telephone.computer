// Package disk reads what a running core holds in core.sqlite that no core API answers yet, as a flow test's
// assertion: the file is opened read-only beside the core's own connections, so reading changes nothing.
package disk

import (
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"testing"

	// The driver core.sqlite is written with, so the file is read as it was written.
	_ "github.com/mattn/go-sqlite3"
	"google.golang.org/protobuf/proto"

	apiv1 "telephone.computer/shared/gen/api/v1"
)

// HeldOptions are the options core.sqlite holds for one message in one Space, as the server answered them.
type HeldOptions struct {
	Message, Space string
	Texts          []string
}

// HeldNone is a none mark core.sqlite holds: a flagged message whose generation, for the Space, gave no options while
// its chat was open.
type HeldNone struct{ Message, Space string }

// ReadReplyNone reads the none marks the core whose data directory is dir holds in core.sqlite, in message order.
func ReadReplyNone(t testing.TB, dir string) []HeldNone {
	t.Helper()
	db := openReadOnly(t, dir)
	defer closeReadOnly(t, db)
	marks, err := readNone(db)
	if err != nil {
		t.Fatalf("read the none marks: %v", err)
	}
	return marks
}

// ReadReplies reads the reply flags and options the core whose data directory is dir holds in core.sqlite: the flagged
// messages' ids, and each message's options by Space, both in id order.
func ReadReplies(t testing.TB, dir string) (flags []string, options []HeldOptions) {
	t.Helper()
	db := openReadOnly(t, dir)
	defer closeReadOnly(t, db)
	var err error
	if flags, err = readFlags(db); err != nil {
		t.Fatalf("read the reply flags: %v", err)
	}
	if options, err = readOptions(db); err != nil {
		t.Fatalf("read the reply options: %v", err)
	}
	return flags, options
}

// openReadOnly opens dir's core.sqlite read-only, for the caller to close (closeReadOnly) once it has read.
func openReadOnly(t testing.TB, dir string) *sql.DB {
	t.Helper()
	path := filepath.Join(dir, "core.sqlite")
	db, err := sql.Open("sqlite3", (&url.URL{Scheme: "file", Path: path, RawQuery: "mode=ro"}).String())
	if err != nil {
		t.Fatal(err)
	}
	return db
}

// closeReadOnly closes db, so no connection of the reader's outlives its read.
func closeReadOnly(t testing.TB, db *sql.DB) {
	t.Helper()
	if err := db.Close(); err != nil {
		t.Error(err)
	}
}

func readNone(db *sql.DB) (marks []HeldNone, err error) {
	rows, err := db.Query(`SELECT message_id, space_id FROM reply_none ORDER BY message_id, space_id`)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	for rows.Next() {
		var mark HeldNone
		if err := rows.Scan(&mark.Message, &mark.Space); err != nil {
			return nil, err
		}
		marks = append(marks, mark)
	}
	return marks, rows.Err()
}

func readFlags(db *sql.DB) (flags []string, err error) {
	rows, err := db.Query(`SELECT message_id FROM reply_flag ORDER BY message_id`)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		flags = append(flags, id)
	}
	return flags, rows.Err()
}

func readOptions(db *sql.DB) (options []HeldOptions, err error) {
	rows, err := db.Query(`SELECT message_id, space_id, options FROM reply_options ORDER BY message_id, space_id`)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	for rows.Next() {
		var held HeldOptions
		var encoded []byte
		if err := rows.Scan(&held.Message, &held.Space, &encoded); err != nil {
			return nil, err
		}
		answered := &apiv1.FlaggedMessage{}
		if err := proto.Unmarshal(encoded, answered); err != nil {
			return nil, fmt.Errorf("the options of a message are no FlaggedMessage: %w", err)
		}
		for _, option := range answered.GetOptions() {
			held.Texts = append(held.Texts, option.GetText())
		}
		options = append(options, held)
	}
	return options, rows.Err()
}
