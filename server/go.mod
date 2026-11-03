module telephone.computer/server

go 1.27.0

require (
	connectrpc.com/connect v1.21.1
	telephone.computer/shared v0.0.0-00010101000000-000000000000
)

require google.golang.org/protobuf v1.36.12 // indirect

replace telephone.computer/shared => ../shared
