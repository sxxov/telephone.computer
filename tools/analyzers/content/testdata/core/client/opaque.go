package client

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"log/slog"

	"github.com/rs/zerolog"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"

	fixturev1 "telephone.computer/tools/codegen/fixture/gen/fixture/v1"
)

// Encoded logs what encoding/json wrote of a request that holds content: the write is reported, wherever it goes.
func Encoded(r *fixturev1.EchoRequest) {
	body, _ := json.Marshal(r) // want `encoding/json.Marshal writes every field, content field fixture.v1.EchoRequest.text`
	slog.Info("sent", "body", body)
}

// Opaque logs messages whose type it does not name, and what writers wrote of them: any may hold content.
func Opaque(m proto.Message) error {
	slog.Info("sent", "message", m) // want `passes a message of type .* to log/slog.Info, which prints every field`
	body, err := protojson.Marshal(m)
	if err != nil {
		return err
	}
	slog.Info("sent", "body", body) // want `passes what google.golang.org/protobuf/encoding/protojson.Marshal wrote out of a message whose type does not say`
	text := string(body)
	log.Print(text)                // want `passes what google.golang.org/protobuf/encoding/protojson.Marshal wrote`
	log.Print(protojson.Format(m)) // want `passes what google.golang.org/protobuf/encoding/protojson.Format wrote`
	indented, _ := protojson.MarshalOptions{Multiline: true}.Marshal(m)
	_ = fmt.Errorf("sent %s", indented) // want `passes what \(google.golang.org/protobuf/encoding/protojson.MarshalOptions\).Marshal wrote`
	var encoded, _ = json.Marshal(m)
	panic(errors.New(string(encoded))) // want `passes what encoding/json.Marshal wrote`
}

// Zerologged logs the same through bridgev2's logger.
func Zerologged(log zerolog.Logger, m proto.Message) {
	log.Info().Interface("message", m).Msg("sent") // want `passes a message of type .* to \(\*github.com/rs/zerolog.Event\).Interface`
	text := protojson.Format(m)
	log.Info().Str("message", text).Msg("sent") // want `passes what google.golang.org/protobuf/encoding/protojson.Format wrote out of a message whose type does not say whether it holds content or a secret to \(\*github.com/rs/zerolog.Event\).Str`
}

// Kept writes a message out and keeps it, as the core may: only a sink is judged.
func Kept(m proto.Message) ([]byte, error) {
	b, err := protojson.Marshal(m)
	slog.Info("wrote", "bytes", len(b))
	return b, err
}

// Generic logs a message whose type is a type parameter.
func Generic[M proto.Message](m M, others []M) {
	slog.Info("sent", "message", m) // want `passes a message of type M to log/slog.Info`
	slog.Info("sent", "count", len(others))
}
