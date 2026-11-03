package main

import (
	"fmt"

	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
	"telephone.computer/tools/internal/privacy"
)

// refused are the well-known types no field of the server API may hold, directly, repeated or as a map's values: those
// that hold a value of any shape, which no declaration on the field can describe, and the wrappers, since an optional
// scalar is proto3's optional field.
var refused = map[protoreflect.FullName]bool{
	"google.protobuf.Any": true, "google.protobuf.Struct": true, "google.protobuf.Value": true,
	"google.protobuf.ListValue": true, "google.protobuf.DoubleValue": true, "google.protobuf.FloatValue": true,
	"google.protobuf.Int64Value": true, "google.protobuf.UInt64Value": true, "google.protobuf.Int32Value": true,
	"google.protobuf.UInt32Value": true, "google.protobuf.BoolValue": true, "google.protobuf.StringValue": true,
	"google.protobuf.BytesValue": true,
}

// Shape is a field whose shape the server API refuses, whatever it declares.
type Shape struct {
	File, Name string
	// Why says what is refused, as the report's line goes on after the field's name.
	Why string
}

// Shapes returns each field of the files under prefix that holds a refused well-known type, or that declares
// SENSITIVITY_CONTENT and holds no text (privacy.Text), in the set's order, after those of the messages each message
// nests.
func Shapes(set *descriptorpb.FileDescriptorSet, prefix string) ([]Shape, error) {
	files, err := described(set, []string{prefix})
	if err != nil {
		return nil, err
	}
	var shapes []Shape
	for _, file := range files {
		shapes = shaped(shapes, file.Path(), file.Messages())
	}
	return shapes, nil
}

// shaped appends the refused shapes among each message's fields, after those of the messages it nests.
func shaped(shapes []Shape, file string, messages protoreflect.MessageDescriptors) []Shape {
	for i := range messages.Len() {
		message := messages.Get(i)
		if message.IsMapEntry() {
			continue
		}
		shapes = shaped(shapes, file, message.Messages())
		for j := range message.Fields().Len() {
			fd := message.Fields().Get(j)
			held := fd.Message()
			if fd.IsMap() {
				held = fd.MapValue().Message()
			}
			if held != nil && refused[held.FullName()] {
				shapes = append(shapes, Shape{file, string(fd.FullName()), fmt.Sprintf("holds %s: the API holds "+
					"no value of any shape, and spells an optional scalar as an optional field", held.FullName())})
			}
			if privacy.Level(fd) == privacyv1.Sensitivity_SENSITIVITY_CONTENT && !privacy.Text(fd) {
				shapes = append(shapes, Shape{file, string(fd.FullName()), fmt.Sprintf("declares SENSITIVITY_CONTENT "+
					"but holds no text (%s): content is a string or bytes field", kind(fd))})
			}
		}
	}
	return shapes
}
