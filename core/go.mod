module telephone.computer/core

go 1.27.0

require (
	github.com/mattn/go-sqlite3 v1.14.52
	google.golang.org/protobuf v1.36.12
	telephone.computer/shared v0.0.0-00010101000000-000000000000
)

require (
	golang.org/x/mobile v0.0.0-20260908204917-8b95e45f8d3e // indirect
	golang.org/x/mod v0.41.0 // indirect
	golang.org/x/sync v0.23.0 // indirect
	golang.org/x/tools v0.50.0 // indirect
)

tool (
	golang.org/x/mobile/cmd/gobind
	golang.org/x/mobile/cmd/gomobile
)

replace telephone.computer/shared => ../shared
