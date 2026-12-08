package oidc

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

// MarshalAppend writes into its first argument's array whether or not its result is kept.
func logAppendedSecret(message *corev1.WriteSecretRequest) {
	buf := make([]byte, 0, 1024)
	_, _ = proto.MarshalOptions{}.MarshalAppend(buf, message)
	slog.Info("marshal", "data", buf[:cap(buf)]) // want `a revealed secret goes where it may leave`
}

func logAppendedThroughTheMethodExpression(message *corev1.WriteSecretRequest) {
	buf := make([]byte, 0, 1024)
	_, _ = proto.MarshalOptions.MarshalAppend(proto.MarshalOptions{}, buf, message)
	slog.Info("marshal", "data", buf[:cap(buf)]) // want `a revealed secret goes where it may leave`
}

func logReappended(message *corev1.WriteSecretRequest, buf []byte) {
	buf, _ = proto.MarshalOptions{}.MarshalAppend(buf[:0], message)
	slog.Info("marshal", "data", buf) // want `a revealed secret goes where it may leave`
}
