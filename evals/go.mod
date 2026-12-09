module telephone.computer/evals

go 1.27.0

replace telephone.computer/server => ../server

replace telephone.computer/shared => ../shared

require (
	telephone.computer/server v0.0.0-00010101000000-000000000000
	telephone.computer/shared v0.0.0-00010101000000-000000000000
)

require (
	buf.build/gen/go/bufbuild/protovalidate/protocolbuffers/go v1.36.12-20260825204119-511051f7f437.2 // indirect
	connectrpc.com/connect v1.21.1 // indirect
	google.golang.org/protobuf v1.36.12 // indirect
)
