package main

import (
	"fmt"
	"strings"

	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"

	"telephone.computer/tools/internal/privacy"
)

// Shape is a field whose shape the server API refuses, whatever it declares.
type Shape struct {
	File, Name string
	// Why says what is refused, as the report's line goes on after the field's name.
	Why string
}

// ListShapes returns each field of the files under prefix that holds a message from outside them other than a Timestamp
// (privacy.Timestamp, an instant, which holds no text), or that declares content or a secret (privacy.IsWithheld) and
// holds no text (privacy.IsText), in the set's order, after those of the messages each message nests. It owns both
// rules for requests and responses alike: tools/cmd/codegen's go-server, which types only requests, fails on the same
// shapes without saying why.
func ListShapes(set *descriptorpb.FileDescriptorSet, prefix string) ([]Shape, error) {
	var shapes []Shape
	err := visitSetMessages(set, []string{prefix}, func(file string, message protoreflect.MessageDescriptor) {
		for j := range message.Fields().Len() {
			fd := message.Fields().Get(j)
			held := privacy.FindMessage(fd)
			if held != nil && held.FullName() != privacy.Timestamp && !strings.HasPrefix(held.ParentFile().Path(), prefix) {
				shapes = append(shapes, Shape{file, string(fd.FullName()), fmt.Sprintf("holds %s: a field holds a "+
					"message of the API's own or a Timestamp, so no value of any shape, and an optional scalar is an "+
					"optional field", held.FullName())})
			}
			// A field with no text that declares nothing is neither, so only a declaration is refused here.
			if privacy.IsWithheld(fd) && !privacy.IsText(fd) {
				shapes = append(shapes, Shape{file, string(fd.FullName()), fmt.Sprintf("declares %s but holds no "+
					"text (%s): content and a secret are a string or bytes field", privacy.ReadLevel(fd), describeKind(fd))})
			}
		}
	})
	return shapes, err
}
