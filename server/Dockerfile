# The server image (RFC §7.1): one stage builds a static binary, the other runs it with nothing else.
# The build context is the repository root, because the binary builds in the Go workspace:
#   docker build -f server/Dockerfile .
# Staging builds it on Fly's remote builder through `mise run deploy:staging` (server/fly.toml).

# golang:1.27.1-trixie (the Go that mise.toml pins), pinned to its multi-arch index digest.
FROM golang:1.27.1-trixie@sha256:8f58fd67ea075142d947a60e0caa4317746a55118d312f027793d382c7741734 AS build
WORKDIR /src
# The workspace and every module's go.mod before any source, so a source change reuses the module download.
COPY go.work* ./
COPY core/go.* core/
COPY evals/go.* evals/
COPY server/go.* server/
COPY shared/go.* shared/
COPY tools/go.* tools/
COPY server/ server/
COPY shared/ shared/
RUN --mount=type=cache,target=/root/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /out/server ./server/cmd/server

# distroless static's files (Debian 13): CA certificates, tzdata, its users and /tmp, no shell, pinned to its index
# digest. Its files and not its image, whose configuration sets SSL_CERT_FILE, one of the variables server/config's
# Runtime lists and refuses outside dev; crypto/x509 reads the same certificates by default.
# It starts as root, since Fly mounts the volume root-owned, and drops root before it touches the volume
# (server/harden): it hands the volume to distroless's nonroot user, harden.User, and runs as that user.
# The image has no /data on purpose: a machine booted without its volume fails at boot instead of writing to its
# ephemeral disk.
FROM scratch
COPY --from=gcr.io/distroless/static-debian13@sha256:448810357cc8e67b7208988abdba0f5ec3d3aebee0a5b13eb624979792cffc0f / /
COPY --from=build /out/server /server
EXPOSE 8080
ENTRYPOINT ["/server"]
