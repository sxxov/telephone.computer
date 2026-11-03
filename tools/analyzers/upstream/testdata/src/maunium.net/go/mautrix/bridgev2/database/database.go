// Package database is a stub of bridgev2's database: typed queries over dbutil.
package database

import "go.mau.fi/util/dbutil"

type Database struct {
	*dbutil.Database
	Message *MessageQuery
}

type MessageQuery struct{}

func (mq *MessageQuery) GetPartByMXID(mxid string) error { return nil }
