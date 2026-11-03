module telephone.computer/tools

go 1.27.0

require (
	buf.build/gen/go/bufbuild/protovalidate/protocolbuffers/go v1.36.12-20260825204119-511051f7f437.2
	connectrpc.com/connect v1.21.1
	golang.org/x/mod v0.42.0
	golang.org/x/tools v0.52.0
	google.golang.org/protobuf v1.36.12
	gopkg.in/yaml.v3 v3.0.1
	telephone.computer/core v0.0.0-00010101000000-000000000000
	telephone.computer/server v0.0.0-00010101000000-000000000000
	telephone.computer/shared v0.0.0-00010101000000-000000000000
)

require (
	github.com/mattn/go-sqlite3 v1.14.52 // indirect
	golang.org/x/sync v0.24.0 // indirect
)

replace telephone.computer/core => ../core

replace telephone.computer/shared => ../shared

replace telephone.computer/server => ../server
