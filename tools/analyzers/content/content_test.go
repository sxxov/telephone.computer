package content

import (
	"io/fs"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/descriptorpb"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
)

// fixture is the schema testdata's shared/gen/api/fixture/v1 stub was written from, indexed as linked indexes the
// real one.
func fixture(t *testing.T) map[string]protoreflect.MessageDescriptor {
	t.Helper()
	level := func(s privacyv1.Sensitivity) *descriptorpb.FieldOptions {
		options := &descriptorpb.FieldOptions{}
		proto.SetExtension(options, privacyv1.E_Sensitivity, s)
		return options
	}
	type (
		kind    = descriptorpb.FieldDescriptorProto_Type
		options = descriptorpb.FieldOptions
	)
	field := func(name string, number int32, kind kind, options *options) *descriptorpb.FieldDescriptorProto {
		return &descriptorpb.FieldDescriptorProto{
			Name: proto.String(name), Number: proto.Int32(number), Type: kind.Enum(), Options: options,
			Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), JsonName: proto.String(name),
		}
	}
	message := func(name string, fields ...*descriptorpb.FieldDescriptorProto) *descriptorpb.DescriptorProto {
		return &descriptorpb.DescriptorProto{Name: proto.String(name), Field: fields}
	}
	const (
		text  = descriptorpb.FieldDescriptorProto_TYPE_STRING
		msg   = descriptorpb.FieldDescriptorProto_TYPE_MESSAGE
		count = descriptorpb.FieldDescriptorProto_TYPE_INT64
	)
	author := field("author", 3, msg, nil)
	author.TypeName = proto.String(".api.fixture.v1.Person")
	notes := field("notes", 1, msg, nil)
	notes.TypeName = proto.String(".api.fixture.v1.Note")
	notes.Label = descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum()
	said := field("said", 1, text, level(privacyv1.Sensitivity_SENSITIVITY_CONTENT))
	joined := field("joined", 2, count, nil)
	said.OneofIndex, joined.OneofIndex = proto.Int32(0), proto.Int32(0)
	event := message("Event", said, joined)
	event.OneofDecl = []*descriptorpb.OneofDescriptorProto{{Name: proto.String("body")}}
	file, err := protodesc.NewFile(&descriptorpb.FileDescriptorProto{
		Name: proto.String("api/fixture/v1/fixture.proto"), Package: proto.String("api.fixture.v1"),
		Syntax: proto.String("proto3"),
		MessageType: []*descriptorpb.DescriptorProto{
			message("Note", field("text", 1, text, level(privacyv1.Sensitivity_SENSITIVITY_CONTENT)),
				field("title", 2, text, level(privacyv1.Sensitivity_SENSITIVITY_NONE)), author),
			message("Person", field("name", 1, text, level(privacyv1.Sensitivity_SENSITIVITY_IDENTIFIER))),
			message("Thread", notes, field("id", 2, text, level(privacyv1.Sensitivity_SENSITIVITY_IDENTIFIER))),
			event,
			message("Version", field("number", 1, descriptorpb.FieldDescriptorProto_TYPE_UINT64, nil)),
		},
	}, protoregistry.GlobalFiles)
	if err != nil {
		t.Fatal(err)
	}
	index := map[string]protoreflect.MessageDescriptor{}
	for i := range file.Messages().Len() {
		md := file.Messages().Get(i)
		index["telephone.computer/shared/gen/api/fixture/v1."+string(md.Name())] = md
	}
	return index
}

func TestContent(t *testing.T) {
	index := fixture(t)
	messages = func() map[string]protoreflect.MessageDescriptor { return index }
	analysistest.Run(t, analysistest.TestData(), Analyzer,
		"telephone.computer/server/notes",
		"telephone.computer/core/client",
		"telephone.computer/tools/debug",
		"telephone.computer/shared/gen/api/fixture/v1",
	)
}

// Every schema file of the server API is linked, so linked indexes each of its messages under its Go type.
func TestEveryAPIFileIsLinked(t *testing.T) {
	index := linked()
	indexed := map[protoreflect.FullName]bool{}
	for _, md := range index {
		indexed[md.FullName()] = true
	}
	schema := filepath.Join("..", "..", "..", "schema")
	files := 0
	err := filepath.WalkDir(filepath.Join(schema, "api"), func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || !strings.HasSuffix(path, ".proto") {
			return err
		}
		files++
		rel, err := filepath.Rel(schema, path)
		if err != nil {
			return err
		}
		file, err := protoregistry.GlobalFiles.FindFileByPath(filepath.ToSlash(rel))
		if err != nil {
			t.Errorf("%s is not linked: import its generated package in content.go", rel)
			return nil
		}
		for i := range file.Messages().Len() {
			if name := file.Messages().Get(i).FullName(); !indexed[name] {
				t.Errorf("%s: %s has no Go type in the index", rel, name)
			}
		}
		return nil
	})
	if err != nil || files == 0 {
		t.Fatalf("read %d schema files: %v", files, err)
	}
}
