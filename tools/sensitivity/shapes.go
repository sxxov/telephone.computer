package main

import (
	"fmt"
	"strings"

	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
	"telephone.computer/tools/internal/privacy"
)

// Shape is a field whose shape the server API refuses, whatever it declares.
type Shape struct {
	File, Name string
	// Why says what is refused, as the report's line goes on after the field's name.
	Why string
}

// Shapes returns each field of the files under prefix that holds a message from outside them other than a Timestamp
// (privacy.Timestamp, an instant, which holds no text), or that declares SENSITIVITY_CONTENT and holds no text (privacy.Text), in the set's order, after those of the
// messages each message nests. It owns both rules for requests and responses alike: tools/codegen's go-server, which
// types only requests, fails on the same shapes without saying why.
func Shapes(set *descriptorpb.FileDescriptorSet, prefix string) ([]Shape, error) {
	var shapes []Shape
	err := visit(set, []string{prefix}, func(file string, message protoreflect.MessageDescriptor) {
		for j := range message.Fields().Len() {
			fd := message.Fields().Get(j)
			held := privacy.Message(fd)
			if held != nil && held.FullName() != privacy.Timestamp && !strings.HasPrefix(held.ParentFile().Path(), prefix) {
				shapes = append(shapes, Shape{file, string(fd.FullName()), fmt.Sprintf("holds %s: a field holds a "+
					"message of the API's own or a Timestamp, so no value of any shape, and an optional scalar is an "+
					"optional field", held.FullName())})
			}
			if privacy.Level(fd) == privacyv1.Sensitivity_SENSITIVITY_CONTENT && !privacy.Text(fd) {
				shapes = append(shapes, Shape{file, string(fd.FullName()), fmt.Sprintf("declares SENSITIVITY_CONTENT "+
					"but holds no text (%s): content is a string or bytes field", kind(fd))})
			}
		}
	})
	return shapes, err
}
