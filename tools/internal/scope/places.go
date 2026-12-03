package scope

import (
	"fmt"
	"maps"
	"slices"
	"strings"
)

// placesRead are the places of Lint that scope has read. Every place is read here, as scope starts, so a place no rule
// reads fails at once (checkPlacesRead) rather than lying in the file unread.
var placesRead = map[string]bool{}

func init() { checkPlacesRead() }

// checkPlacesRead panics on a place of Lint that scope reads nowhere.
func checkPlacesRead() {
	for _, name := range slices.Sorted(maps.Keys(Lint.Places)) {
		if !placesRead[name] {
			panic(fmt.Sprintf("%s: places.%s is read by no rule", LintName, name))
		}
	}
}

// listPlace returns the entries of Lint's place name, as the file writes them, and panics when it has none: a rule
// that reads a place the file lacks would pass everything by.
func listPlace(name string) []string {
	entries, ok := Lint.Places[name]
	if !ok {
		panic(fmt.Sprintf("%s: places.%s is missing", LintName, name))
	}
	placesRead[name] = true
	return entries
}

// listPlacePackages returns the import paths of the packages of ours that Lint's place name lists by folder.
func listPlacePackages(name string) []string {
	entries := listPlace(name)
	paths := make([]string, len(entries))
	for i, entry := range entries {
		paths[i] = Root + "/" + entry
	}
	return paths
}

// readPlacePackage returns the import path of the one package of ours that Lint's place name names.
func readPlacePackage(name string) string { return readOnePlace(name, listPlacePackages(name)) }

// listPlaceFunctions returns the functions of ours that Lint's place name lists, each as go/types writes its full
// name (resolvePlaceFunction).
func listPlaceFunctions(name string) []string {
	entries := listPlace(name)
	functions := make([]string, len(entries))
	for i, entry := range entries {
		functions[i] = resolvePlaceFunction(entry)
	}
	return functions
}

// readPlaceFunction returns the one function of ours that Lint's place name names, as listPlaceFunctions writes it.
func readPlaceFunction(name string) string { return readOnePlace(name, listPlaceFunctions(name)) }

// readPlaceFile returns the one path, from the repository's root, that Lint's place name names.
func readPlaceFile(name string) string { return readOnePlace(name, listPlace(name)) }

// readOnePlace returns the one entry of the place name, and panics when it holds another number.
func readOnePlace(name string, entries []string) string {
	if len(entries) != 1 {
		panic(fmt.Sprintf("%s: places.%s holds %d entries; it names one", LintName, name, len(entries)))
	}
	return entries[0]
}

// resolvePlaceFunction returns a function of ours, named as a place names it, by its package's folder, as go/types
// writes its full name: server/llm.encode as telephone.computer/server/llm.encode, (*server/llm.Gateway).post as
// (*telephone.computer/server/llm.Gateway).post.
func resolvePlaceFunction(entry string) string {
	path := strings.TrimLeft(entry, "(*")
	return entry[:len(entry)-len(path)] + Root + "/" + path
}

// findPlacePackage returns the folder of the package a place's function entry names, as in (*server/llm.Gateway).post,
// or "" for an entry that names no function.
func findPlacePackage(entry string) string {
	entry = strings.TrimLeft(entry, "(*")
	slash := strings.LastIndex(entry, "/") + 1
	if dot := strings.Index(entry[slash:], "."); dot > 0 {
		return entry[:slash+dot]
	}
	return ""
}
