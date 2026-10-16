package mobile

import (
	"context"
	"errors"
	"time"

	devicesync "telephone.computer/connector-runtime/sync"

	"telephone.computer/connector-runtime/localmatrix"
)

// Clearing the media cache (M10, U15). The cache is what readMedia
// downloaded; emptying it costs only a download the next time a picture is on
// screen. It holds nothing a send or an upload needs: a file a person sends is
// read from the app's own file when the send is claimed, and the sync
// service's attachments are fetched into memory for one stream, so neither
// has a file here.

// sweepAvatars removes the kept avatar pictures no row uses, except those
// kept in the last grace (localmatrix.SweepAvatars).
func (runtime *Runtime) sweepAvatars(ctx context.Context) (localmatrix.AvatarSweep, error) {
	matrix, ok := runtime.bridge.Matrix.(*localmatrix.Connector)
	if !ok {
		return localmatrix.AvatarSweep{}, errors.New("connector has no local matrix")
	}
	return matrix.SweepAvatars(ctx, nativeAvatarSweepGraceMs*time.Millisecond)
}

// sweepAvatarsAtOpen runs the sweep once the bridge's tables exist. A failed
// sweep leaves pictures that the next open or clear removes, so it is
// logged and does not stop the connector.
func (runtime *Runtime) sweepAvatarsAtOpen() {
	sweep, err := runtime.sweepAvatars(context.Background())
	code := ""
	if err != nil {
		code = "sweep_failed"
	}
	mediaLog(runtime.network)("media.avatars_swept", devicesync.Fields{"count": sweep.Files, "code": code})
}

// nativeClearMediaCache empties the read cache and sweeps unused avatar
// pictures, and answers the bytes and files that freed.
func (runtime *Runtime) nativeClearMediaCache(request clearMediaCacheRequest) (clearMediaCacheResponse, error) {
	if _, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation); err != nil {
		return clearMediaCacheResponse{}, err
	}
	files, freed := runtime.media.clear()
	sweep, err := runtime.sweepAvatars(context.Background())
	if err != nil {
		mediaLog(runtime.network)("media.cache_cleared", devicesync.Fields{"count": files, "code": "sweep_failed"})
		return clearMediaCacheResponse{}, err
	}
	mediaLog(runtime.network)("media.cache_cleared", devicesync.Fields{"count": files + sweep.Files})
	return clearMediaCacheResponse{FreedBytes: freed + sweep.Bytes, Files: int64(files + sweep.Files)}, nil
}

// nativeReadMediaCacheSize answers what a clear would free from the read
// cache now (M13), so Settings can show the size before the person clears it.
func (runtime *Runtime) nativeReadMediaCacheSize(request readMediaCacheSizeRequest) (readMediaCacheSizeResponse, error) {
	if _, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation); err != nil {
		return readMediaCacheSizeResponse{}, err
	}
	files, bytes := runtime.media.size()
	return readMediaCacheSizeResponse{Bytes: bytes, Files: int64(files)}, nil
}
