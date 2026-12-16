package main

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// The marks a bound core leaves in its binary: Go keeps each function's name, its package's import path first, in the
// table its runtime needs, stripped or not, and -trimpath leaves the paths as they are. Every bound core holds core/api,
// the package gomobile binds; only the replay build's holds a package of core/replay (proposal 0045).
var (
	boundMark  = []byte("telephone.computer/core/api.")
	replayMark = []byte("telephone.computer/core/replay")
)

// machOMagics are the first four bytes of a Mach-O, thin in either byte order or universal, read big-endian.
var machOMagics = []uint32{0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe}

// core is which core an app build links, as its binaries show.
type core struct {
	// bound says a binary of the build holds a bound core; replay, that one holds the replay build's.
	bound, replay bool
}

// readCore reads which core the app build whose server product lies at path links, from the binaries it ships: every
// Mach-O in an iOS app's folder, the one its Info.plist lies in, the app's, its debug library's and each extension's
// alike; and every native library in an Android variant's APK, the one its build writes for the variant whose
// BuildConfig.java path names (findAPK). An error is a build whose binaries it cannot read.
func readCore(path string) (core, error) {
	switch filepath.Base(path) {
	case plist:
		return readAppCore(filepath.Dir(path))
	case buildConfig:
		apk, err := findAPK(path)
		if err != nil {
			return core{}, err
		}
		return readAPKCore(apk)
	}
	return core{}, fmt.Errorf("%s is neither an app's built %s nor a variant's generated %s", path, plist, buildConfig)
}

// readCoreVerdict reads the core of the build whose server product lies at path and returns why the build may not link
// it, or else allowed, why its server is allowed, with which core it links. journey says the build is a journey's.
func readCoreVerdict(path string, journey bool, allowed string) (refusal, why string) {
	c, err := readCore(path)
	if err != nil {
		return "ships binaries product cannot read for their core: " + err.Error(), ""
	}
	if refusal := judgeCore(c, journey); refusal != "" {
		return refusal, ""
	}
	if c.replay {
		return "", allowed + "; it links the replay build's core, as a journey's build does"
	}
	return "", allowed + "; it links the release core"
}

// judgeCore returns why an app build may not link c, or "" when it may: a journey's build, which journey says it is,
// links the replay build's core and no other, and every other build links a bound core that is not the replay build's.
func judgeCore(c core, journey bool) string {
	switch {
	case !c.bound:
		return "holds no bound core in any binary, so which core it links cannot be read"
	case c.replay && !journey:
		return "links the replay build's core (core/replay), which only a journey's build may: a release build holds " +
			"no player and no recording"
	case !c.replay && journey:
		return "is a journey's build but links the release core, so its journeys would dial WhatsApp: build it over " +
			"the replay bind"
	}
	return ""
}

// readAppCore reads every Mach-O under the app folder dir.
func readAppCore(dir string) (core, error) {
	if !strings.HasSuffix(dir, ".app") {
		return core{}, fmt.Errorf("%s is not an app's folder, so it holds no binaries to read", dir)
	}
	var c core
	err := filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil || !entry.Type().IsRegular() {
			return err
		}
		found, err := readMachOCore(path)
		c.bound, c.replay = c.bound || found.bound, c.replay || found.replay
		return err
	})
	return c, err
}

// readMachOCore reads the file at path for the core's marks when it is a Mach-O, and reads nothing from another file.
func readMachOCore(path string) (c core, err error) {
	file, err := os.Open(path)
	if err != nil {
		return core{}, err
	}
	defer func() { err = errors.Join(err, file.Close()) }()
	var magic [4]byte
	if _, err := io.ReadFull(file, magic[:]); err != nil {
		return core{}, nil // shorter than a Mach-O's magic, so no binary
	}
	if !slices.Contains(machOMagics, binary.BigEndian.Uint32(magic[:])) {
		return core{}, nil
	}
	return scanMarks(io.MultiReader(bytes.NewReader(magic[:]), file))
}

// readAPKCore reads every native library in the APK at path.
func readAPKCore(path string) (c core, err error) {
	archive, err := zip.OpenReader(path)
	if err != nil {
		return core{}, err
	}
	defer func() { err = errors.Join(err, archive.Close()) }()
	for _, file := range archive.File {
		if !strings.HasPrefix(file.Name, "lib/") || !strings.HasSuffix(file.Name, ".so") {
			continue
		}
		found, err := readLibraryCore(file)
		if err != nil {
			return core{}, err
		}
		c.bound, c.replay = c.bound || found.bound, c.replay || found.replay
	}
	return c, nil
}

// readLibraryCore reads one native library of an APK for the core's marks.
func readLibraryCore(file *zip.File) (c core, err error) {
	library, err := file.Open()
	if err != nil {
		return core{}, err
	}
	defer func() { err = errors.Join(err, library.Close()) }()
	return scanMarks(library)
}

// findAPK returns the APK the Android build that generated the BuildConfig.java at path writes: AGP generates a
// variant's under <module>/build/generated/source/buildConfig/<variant>/ and writes its APK as
// <module>/build/outputs/apk/<variant>/<module>-<variant>.apk.
func findAPK(path string) (string, error) {
	module, rest, ok := strings.Cut(filepath.ToSlash(path), "/build/generated/source/buildConfig/")
	variant, _, _ := strings.Cut(rest, "/")
	if !ok || variant == "" {
		return "", fmt.Errorf("%s lies in no module's generated buildConfig folder, so no APK is known for it", path)
	}
	return filepath.FromSlash(fmt.Sprintf("%s/build/outputs/apk/%s/%s-%s.apk", module, variant, filepath.Base(module),
		variant)), nil
}

// scanChunk is how much of a binary scanMarks holds at once.
const scanChunk = 1 << 20

// scanMarks reads r to its end for the core's marks, a chunk at a time, each chunk overlapping the last by a mark's
// length less one, so a mark across two chunks is found.
func scanMarks(r io.Reader) (core, error) {
	var c core
	overlap := max(len(boundMark), len(replayMark)) - 1
	buffer := make([]byte, overlap+scanChunk)
	kept := 0
	for {
		n, err := io.ReadFull(r, buffer[kept:])
		window := buffer[:kept+n]
		c.bound = c.bound || bytes.Contains(window, boundMark)
		c.replay = c.replay || bytes.Contains(window, replayMark)
		if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
			return c, nil
		}
		if err != nil {
			return c, err
		}
		kept = copy(buffer, window[len(window)-overlap:])
	}
}
