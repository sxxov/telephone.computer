// Package protoset builds the repository's schema with buf into descriptors, for the tools that read it as declared
// rather than through the Go code generated from it.
package protoset

import (
	"context"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/descriptorpb"

	"telephone.computer/tools/internal/command"
)

// Build returns the schema buf builds in dir, its options decoded through the extensions the calling binary links.
func Build(dir string) (*descriptorpb.FileDescriptorSet, error) {
	out, err := command.CaptureOutput(context.Background(), command.Spec{Dir: dir}, "buf", "build", "-o", "-")
	if err != nil {
		return nil, err
	}
	set := new(descriptorpb.FileDescriptorSet)
	return set, proto.Unmarshal(out, set)
}
