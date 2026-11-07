// Package imagecheck holds the arch test over the server's image (server/Dockerfile), which copies its build context
// whole. The image builds the server in the Go workspace, which loads every module go.work uses, so the context must
// carry go.work and each module's go.mod and go.sum: the test checks that Dockerfile.dockerignore names each by a
// literal exception, or names its module's folder, and a pattern counts as neither. It reads the modules from go.work
// itself (tools/workspace). Whether Docker then sends them is proven by the image's build, at deploy and in the restore
// drill.
package imagecheck
