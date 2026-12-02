// Package replay stands in for core/replay (scope.Replay), which writes a protocol library's message out to scrub it
// and never ships in a release build: its writes are not judged, but its sinks are.
package replay

import (
	"log/slog"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

// Encode writes m out for the scrubber, which is no sink.
func Encode(m proto.Message) ([]byte, error) {
	return protojson.MarshalOptions{AllowPartial: true}.Marshal(m)
}

// Logged logs m, which no package may.
func Logged(m proto.Message) {
	slog.Info("recorded", "message", m) // want `passes a message of type .*protoreflect.ProtoMessage to log/slog.Info`
}
