package client

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"log/slog"
	"strings"

	"github.com/rs/zerolog"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/encoding/prototext"
	"google.golang.org/protobuf/proto"

	fixturev1 "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"
)

// Encoded logs what encoding/json wrote of a request that holds content: the write is reported, wherever it goes.
func Encoded(r *fixturev1.EchoRequest) {
	body, _ := json.Marshal(r) // want `encoding/json.Marshal writes every field, content field fixture.v1.EchoRequest.text`
	slog.Info("sent", "body", body)
}

// Opaque logs messages whose type it does not name, and writes them out: any may hold content, so each write is
// reported where it is made, whatever becomes of what it wrote.
func Opaque(m proto.Message) error {
	slog.Info("sent", "message", m)   // want `passes a message of type .*protoreflect.ProtoMessage to log/slog.Info, which prints every field`
	body, err := protojson.Marshal(m) // want `google.golang.org/protobuf/encoding/protojson.Marshal writes every field of a message whose type does not say whether it holds content or a secret`
	if err != nil {
		return err
	}
	slog.Info("sent", "body", body[:])
	log.Print(strings.TrimSpace(string(body)))
	log.Print(protojson.Format(m))                                      // want `protojson.Format writes every field of a message whose type` `passes a message of type .*ProtoMessage to log.Print`
	indented, _ := protojson.MarshalOptions{Multiline: true}.Marshal(m) // want `\(google.golang.org/protobuf/encoding/protojson.MarshalOptions\).Marshal writes every field of a message whose type`
	_ = fmt.Errorf("sent %s", indented)
	var encoded, _ = json.Marshal(m) // want `encoding/json.Marshal writes every field of a message whose type`
	panic(errors.New(string(encoded)))
}

// describe returns what prototext wrote of a message, which no sink here receives: the write is reported.
func describe(m proto.Message) string { return prototext.Format(m) } // want `prototext.Format writes every field of a message whose type`

// Held passes an opaque message to a sink inside what holds it: a conversion, a slice, a map, a helper's result.
func Held(m proto.Message, byName map[string]proto.Message) {
	slog.Info("sent", "m", any(m))              // want `passes a message of type .*protoreflect.ProtoMessage to log/slog.Info`
	slog.Info("sent", "ms", []proto.Message{m}) // want `passes a message of type .*protoreflect.ProtoMessage to log/slog.Info`
	slog.Info("sent", "byName", byName)         // want `passes a message of type .*protoreflect.ProtoMessage to log/slog.Info`
	slog.Info("sent", "d", describe(m))         // want `passes a message of type .*protoreflect.ProtoMessage to log/slog.Info`
	log.Print(fmt.Sprint(m))                    // want `passes a message of type .*protoreflect.ProtoMessage to fmt.Sprint`
}

// Described passes what a message's type says of itself, and how large it is: neither is a field.
func Described(m proto.Message) {
	slog.Info("sent", "type", m.ProtoReflect().Descriptor().FullName(), "bytes", proto.Size(m))
}

// Zerologged logs the same through bridgev2's logger.
func Zerologged(log zerolog.Logger, m proto.Message) {
	log.Info().Interface("message", m).Msg("sent") // want `passes a message of type .* to \(\*github.com/rs/zerolog.Event\).Interface`
}

// Generic logs a message whose type is a type parameter.
func Generic[M proto.Message](m M, others []M) {
	slog.Info("sent", "message", m) // want `passes a message of type M to log/slog.Info`
	slog.Info("sent", "count", len(others))
	slog.Info("sent", "all", others) // want `passes a message of type M to log/slog.Info`
}
