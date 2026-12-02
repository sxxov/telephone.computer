package llm

import (
	"log/slog"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

func logEncodedContent(message *corev1.SendRequest) {
	data, _ := proto.Marshal(message)
	slog.Info("marshal", "data", data) // want `a revealed value goes where it may leave`
}

func logEncodedOpaque(message proto.Message) {
	data, _ := proto.MarshalOptions.Marshal(proto.MarshalOptions{}, message)
	slog.Info("marshal", "data", data) // want `a revealed value goes where it may leave`
}

func logEncodedPublic(message *timestamppb.Timestamp) {
	data, _ := proto.Marshal(message)
	slog.Info("marshal", "data", data)
}

func encodedSize(message *corev1.SendRequest) int {
	data, _ := proto.Marshal(message)
	return len(data)
}
