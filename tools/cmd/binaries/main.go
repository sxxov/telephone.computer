// Command binaries fails on compiled code, an archive or a database in the tree: a file, anywhere in the repository,
// tracked or new but not ignored, that starts as a Mach-O (thin or universal), ELF or PE executable, an ar or zip
// archive, a WebAssembly module, or a SQLite database or write-ahead log does, whatever its name. A build's output
// belongs in an ignored folder, such as .build/; committed, it is code that no rule reads, or an archive that can hold
// any, and a stray one costs every clone its size. A database copied from a device or a server holds what it stored:
// messages, memories, a network's keys. A file the repository needs comes by proposal, which names it in Allowed
// (RFC §12, on proposal 0007).
//
// It reads the first bytes of each file git lists, so an ignored build folder is not read, nor a symlink or a
// submodule, which hold no bytes of their own.
//
//	binaries [-dry-run] [-verbose] [-yes]
package main

import (
	"bytes"
	"debug/elf"
	"debug/macho"
	"encoding/binary"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"

	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/git"
)

// Allowed are the files in Formats the repository holds, each by a proposal, slash-separated from its root: the
// databases an older build of the core wrote, which the upgrade test opens at the current pins (proposal 0057).
var Allowed = []string{
	"core/networks/whatsapp/testdata/upgrade/mautrix-go-v0.33.0/data/core.sqlite",
	"core/networks/whatsapp/testdata/upgrade/mautrix-go-v0.33.0/data/networks/whatsapp.sqlite",
}

// Format is a format the check refuses, by the bytes its files start with.
type Format struct {
	Name  string
	Magic []byte
	// Confirm, when set, tells a file of the format from one that only starts the same way.
	Confirm func(io.ReaderAt) (bool, error)
}

// Formats are the formats the check refuses. A Mach-O file's number is in its target's byte order, so both are; Java's
// class files start as a universal Mach-O does, and are compiled code too. A jar, an aar, an apk or an ipa is a zip
// archive. Every store here keeps its database in WAL mode (shared/database), so a copy taken while it runs holds its
// newest commits in the write-ahead log beside it, whose header names no database. The standard library names
// Mach-O's and ELF's numbers; the rest are below.
var Formats = slices.Concat(
	listBothOrders("a Mach-O executable", macho.Magic32, macho.Magic64),
	listBothOrders("a Mach-O universal executable", macho.MagicFat, magicFat64),
	[]Format{
		{Name: "an ELF executable", Magic: []byte(elf.ELFMAG)},
		{Name: "a PE executable", Magic: []byte(dosMagic), Confirm: isPE},
		{Name: "an ar archive", Magic: []byte(arMagic)},
		{Name: "a zip archive", Magic: []byte(zipMagic)},
		{Name: "a WebAssembly module", Magic: []byte(wasmMagic)},
		{Name: "a SQLite database", Magic: []byte(sqliteMagic)},
		{Name: "a SQLite write-ahead log", Magic: []byte(walMagic)},
		{Name: "a SQLite write-ahead log", Magic: []byte(walMagicBig)},
	},
)

// The numbers no package of the standard library exports. modernc.org/sqlite/lib (lib below) exports SQLite's, but
// importing it would compile SQLite into this check, so they are copied, each naming lib's constant.
const (
	magicFat64  uint32 = 0xcafebabf            // a universal Mach-O whose slices' offsets are 64-bit (FAT_MAGIC_64)
	dosMagic           = "MZ"                  // a DOS header's, which a PE file starts with
	peOffset           = 0x3c                  // where a DOS header holds the offset of a PE file's signature
	peSignature        = "PE\x00\x00"          // a PE file's signature
	arMagic            = "!<arch>\n"           // an ar archive's, a static library's (.a)
	zipMagic           = "PK\x03\x04"          // a zip archive's first local file header
	wasmMagic          = "\x00asm"             // a WebAssembly module's binary encoding
	sqliteMagic        = "SQLite format 3\x00" // a SQLite database's header string: lib.SQLITE_FILE_HEADER and a NUL
	walMagic           = "\x37\x7f\x06\x82"    // a SQLite write-ahead log's, little-endian checksums: lib.WAL_MAGIC
	walMagicBig        = "\x37\x7f\x06\x83"    // a SQLite write-ahead log's, big-endian checksums: lib.WAL_MAGIC | 1
)

// listBothOrders returns a format of each of magics, in big- and little-endian byte order.
func listBothOrders(name string, magics ...uint32) []Format {
	var formats []Format
	for _, magic := range magics {
		for _, order := range []binary.AppendByteOrder{binary.BigEndian, binary.LittleEndian} {
			formats = append(formats, Format{Name: name, Magic: order.AppendUint32(nil, magic)})
		}
	}
	return formats
}

// isPE reports whether file, which starts as a DOS header does, holds a PE signature where that header says, which
// tells a Windows executable from text that starts with the same two letters.
func isPE(file io.ReaderAt) (bool, error) {
	var offset [4]byte
	if _, err := file.ReadAt(offset[:], peOffset); err != nil {
		return false, checkEnded(err)
	}
	var signature [len(peSignature)]byte
	if _, err := file.ReadAt(signature[:], int64(binary.LittleEndian.Uint32(offset[:]))); err != nil {
		return false, checkEnded(err)
	}
	return string(signature[:]) == peSignature, nil
}

func main() {
	dryRun := flag.Bool("dry-run", false, "print the formats refused and the files they would read, and read none")
	verbose := flag.Bool("verbose", false, "print every file read")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	flag.Parse()
	files, err := git.ListFiles(".")
	if err != nil {
		fmt.Fprintln(os.Stderr, "binaries:", err)
		os.Exit(2)
	}
	if *dryRun {
		for _, format := range Formats {
			fmt.Printf("refuse %s (% x)\n", format.Name, format.Magic)
		}
		for _, file := range Allowed {
			fmt.Printf("allow %s\n", file)
		}
		for _, file := range files {
			fmt.Println(file)
		}
		return
	}
	os.Exit(run(".", files, Allowed, *verbose, os.Stdout, os.Stderr))
}

func run(root string, files, allowed []string, verbose bool, stdout, stderr io.Writer) int {
	found, err := Find(root, files, allowed)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, "binaries:", err)
		return 2
	}
	if verbose {
		for _, file := range files {
			_, _ = fmt.Fprintln(stdout, file)
		}
	}
	for _, finding := range found {
		_, _ = fmt.Fprintf(stderr, "%s: %s\n", finding.Pos, finding.Message)
	}
	if len(found) > 0 {
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "binaries: %d files, no executable, archive or database\n", len(files))
	return 0
}

// Find returns a finding, at the file's first line, for each of files (slash-separated from root) in one of Formats
// that allowed does not name, and one for each path allowed names that files does not hold, so a file retired by
// deleting it cannot leave its allowance behind (proposal 0036).
func Find(root string, files, allowed []string) ([]findings.Finding, error) {
	var found []findings.Finding
	for _, file := range files {
		if slices.Contains(allowed, file) {
			continue
		}
		format, err := readFormat(filepath.Join(root, filepath.FromSlash(file)))
		if err != nil {
			return nil, err
		}
		if format != "" {
			found = append(found, findings.Finding{
				Pos: file + ":1",
				Message: fmt.Sprintf("%s: build output and data belong in an ignored folder, and a file the "+
					"repository needs comes by proposal (tools/cmd/binaries.Allowed)", format),
			})
		}
	}
	for _, file := range allowed {
		if !slices.Contains(files, file) {
			found = append(found, findings.Finding{Pos: file + ":1",
				Message: "allowed but absent: remove it from Allowed (tools/cmd/binaries.Allowed)"})
		}
	}
	return found, nil
}

// readFormat returns the name of the format in Formats of the file at path, or "" when it is in none or is no regular
// file.
func readFormat(path string) (string, error) {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		return "", err
	}
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	name, err := matchFormat(file)
	return name, errors.Join(err, file.Close())
}

// matchFormat returns the name of the format in Formats that file starts as, or "".
func matchFormat(file io.ReaderAt) (string, error) {
	size := 0
	for _, format := range Formats {
		size = max(size, len(format.Magic))
	}
	head := make([]byte, size)
	n, err := file.ReadAt(head, 0)
	if err := checkEnded(err); err != nil {
		return "", err
	}
	for _, format := range Formats {
		if !bytes.HasPrefix(head[:n], format.Magic) {
			continue
		}
		if format.Confirm == nil {
			return format.Name, nil
		}
		confirmed, err := format.Confirm(file)
		if err != nil {
			return "", err
		}
		if confirmed {
			return format.Name, nil
		}
	}
	return "", nil
}

// checkEnded returns err, or nil when it says only that the file ended before the bytes read.
func checkEnded(err error) error {
	if errors.Is(err, io.EOF) {
		return nil
	}
	return err
}
