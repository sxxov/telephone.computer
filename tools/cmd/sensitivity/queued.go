package main

import (
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
	"telephone.computer/tools/internal/privacy"
)

// QueuedMessage is a message of the server's own types that holds what its queue and rows never keep.
type QueuedMessage struct {
	File string
	// Name is the message's full name.
	Name string
	// Field is the first such field it holds (privacy.Find), by its full name: its own, or one of a message it holds,
	// in any file.
	Field string
	// Why says what that field is.
	Why string
}

// anyShape are the well-known types that hold a value of any shape, which no field's declaration can describe, so a
// queued message holds none of them, whatever the field declares.
var anyShape = map[protoreflect.FullName]bool{
	"google.protobuf.Any": true, "google.protobuf.Struct": true, "google.protobuf.Value": true,
	"google.protobuf.ListValue": true,
}

// ListQueued returns each message of the files under prefix that holds, by a field of its own or of any message it
// holds however deep (privacy.Find), a field that declares content or a secret, or a level this build does not know, or
// that holds a value of any shape (anyShape): the server's own types, which its queue and rows hold, take neither
// (C21). A text field that declares nothing is left to the declaration check, which reports it already. An empty prefix
// names no file.
func ListQueued(set *descriptorpb.FileDescriptorSet, prefix string) ([]QueuedMessage, error) {
	if prefix == "" {
		return nil, nil
	}
	var found []QueuedMessage
	err := visitSetMessages(set, []string{prefix}, func(file string, message protoreflect.MessageDescriptor) {
		if fd := privacy.Find(message, isRefused); fd != nil {
			found = append(found, QueuedMessage{File: file, Name: string(message.FullName()), Field: string(fd.FullName()),
				Why: describeRefusal(fd)})
		}
	})
	return found, err
}

// isRefused reports whether a queued message may not hold fd: it declares content or a secret, or a level this build
// does not know, or it holds a value of any shape.
func isRefused(fd protoreflect.FieldDescriptor) bool {
	if held := privacy.FindMessage(fd); held != nil && anyShape[held.FullName()] {
		return true
	}
	return privacy.IsWithheld(fd) && privacy.ReadLevel(fd) != privacyv1.Sensitivity_SENSITIVITY_UNSPECIFIED
}

// describeRefusal says what a refused field is.
func describeRefusal(fd protoreflect.FieldDescriptor) string {
	if held := privacy.FindMessage(fd); held != nil && anyShape[held.FullName()] {
		return "a " + string(held.FullName()) + ", which holds a value of any shape"
	}
	return describeWithheld(privacy.IsSecret(fd))
}
