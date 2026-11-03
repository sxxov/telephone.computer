module telephone.computer/shared

go 1.27.0

require (
	connectrpc.com/connect v1.21.1
	github.com/mattn/go-sqlite3 v1.14.52
	google.golang.org/protobuf v1.36.12
)

tool (
	connectrpc.com/connect/cmd/protoc-gen-connect-go
	google.golang.org/protobuf/cmd/protoc-gen-go
)
