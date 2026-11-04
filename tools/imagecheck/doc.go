// Package imagecheck holds the arch test over the server's image (server/Dockerfile). The image builds the server in
// the Go workspace, which loads every module go.work uses, so the build context and the Dockerfile's COPY lines must
// carry go.work and each module's go.mod and go.sum: a module either misses fails only the image's build, at deploy.
// The test reads the modules from go.work itself (tools/workspace), never from a list of its own.
package imagecheck
