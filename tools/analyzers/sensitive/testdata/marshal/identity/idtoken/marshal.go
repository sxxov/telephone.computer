package idtoken

import (
	"log/slog"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/anypb"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

func logEncodedSecret(message *corev1.WriteSecretRequest) {
	data, _ := proto.MarshalOptions{}.MarshalAppend(nil, message)
	slog.Info("marshal", "data", data) // want `a revealed secret goes where it may leave`
}

func logEncodedAny(message *anypb.Any) {
	data, _ := proto.MarshalOptions{}.Marshal(message)
	slog.Info("marshal", "data", data) // want `a revealed secret goes where it may leave`
}
