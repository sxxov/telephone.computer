module telephone.computer/tools

go 1.27.0

require (
	connectrpc.com/connect v1.21.1
	golang.org/x/mod v0.42.0
	golang.org/x/tools v0.52.0
	google.golang.org/protobuf v1.36.12
	telephone.computer/core v0.0.0-00010101000000-000000000000
	telephone.computer/shared v0.0.0-00010101000000-000000000000
)

require golang.org/x/sync v0.24.0 // indirect

replace telephone.computer/core => ../core

replace telephone.computer/shared => ../shared
