package main

import (
	"bufio"
	"fmt"
	"io"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/scope"
)

var (
	inlinePattern     = regexp.MustCompile(`\]\(\s*(<[^>]*>|[^)\s]+)`)
	referencePattern  = regexp.MustCompile(`^\s{0,3}\[[^\]]+\]:\s*(<[^>]*>|\S+)`)
	codeSpanPattern   = regexp.MustCompile("`+[^`]*`+")
	schemePattern     = regexp.MustCompile(`^[a-zA-Z][a-zA-Z0-9+.-]*:`)
	fenceStartPattern = regexp.MustCompile("^\\s{0,3}(```|~~~)")
)

// listMarkdown lists the Markdown files the check reads in the repository at root: tracked ones alone, since a checkout
// may hold untracked, unignored folders of other tools' notes, and none of a patched copy's (scope.PatchesApplied),
// whose links upstream wrote.
func listMarkdown(root string) ([]string, error) {
	return git.ListTracked(root, "*.md", ":(exclude)"+scope.PatchesApplied)
}

func run(root string, files []string, verbose bool, stdout, stderr io.Writer) int {
	links, broken, err := Check(root, files)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, "links:", err)
		return 2
	}
	if verbose {
		for _, link := range links {
			_, _ = fmt.Fprintln(stdout, link)
		}
	}
	for _, link := range broken {
		_, _ = fmt.Fprintf(stderr, "%s: broken link to %s\n", link.Pos, link.Target)
	}
	if len(broken) > 0 {
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "links: %d relative links in %d files, all resolve\n", len(links), len(files))
	return 0
}

// Link is one relative link.
type Link struct {
	// Pos is file:line.
	Pos string
	// Target is the link as written; Path is the file it names, from the repository root.
	Target, Path string
}

func (l Link) String() string { return l.Pos + " -> " + l.Path }

// Check returns every relative link in files (paths from root) and the ones whose target does not exist. It reads
// no symlink, as tools/cmd/binaries reads none: the file a link in the tree reaches is checked where it is, and its
// links, read from the symlink's folder, would name other files.
func Check(root string, files []string) (links, broken []Link, err error) {
	for _, file := range files {
		info, err := os.Lstat(filepath.Join(root, file))
		if err != nil {
			return nil, nil, err
		}
		if !info.Mode().IsRegular() {
			continue
		}
		data, err := os.ReadFile(filepath.Join(root, file))
		if err != nil {
			return nil, nil, err
		}
		for _, link := range Extract(file, string(data)) {
			links = append(links, link)
			if _, err := os.Stat(filepath.Join(root, filepath.FromSlash(link.Path))); err != nil {
				broken = append(broken, link)
			}
		}
	}
	return links, broken, nil
}

// Extract returns the relative links in a Markdown file's text: inline links and images, and reference definitions,
// outside fenced blocks and code spans. URLs with a scheme, and bare anchors, are not relative links.
func Extract(file, text string) []Link {
	var links []Link
	dir := path.Dir(file)
	fence := ""
	scanner := bufio.NewScanner(strings.NewReader(text))
	scanner.Buffer(make([]byte, 0, 64*1024), 1<<20)
	for line := 1; scanner.Scan(); line++ {
		content := scanner.Text()
		if marker := fenceStartPattern.FindStringSubmatch(content); marker != nil {
			switch {
			case fence == "":
				fence = marker[1]
			case marker[1] == fence:
				fence = ""
			}
			continue
		}
		if fence != "" {
			continue
		}
		content = codeSpanPattern.ReplaceAllString(content, "")
		var targets []string
		for _, match := range inlinePattern.FindAllStringSubmatch(content, -1) {
			targets = append(targets, match[1])
		}
		if match := referencePattern.FindStringSubmatch(content); match != nil {
			targets = append(targets, match[1])
		}
		for _, target := range targets {
			if resolved, ok := resolveTarget(dir, target); ok {
				links = append(links, Link{Pos: fmt.Sprintf("%s:%d", file, line), Target: target, Path: resolved})
			}
		}
	}
	return links
}

// resolveTarget returns the repository path a link target names, and false for a URL, an anchor or an empty target.
func resolveTarget(dir, target string) (string, bool) {
	target = strings.TrimSuffix(strings.TrimPrefix(target, "<"), ">")
	if schemePattern.MatchString(target) || strings.HasPrefix(target, "//") {
		return "", false
	}
	target, _, _ = strings.Cut(target, "#")
	target, _, _ = strings.Cut(target, "?")
	if target == "" {
		return "", false
	}
	if unescaped, err := url.PathUnescape(target); err == nil {
		target = unescaped
	}
	if strings.HasPrefix(target, "/") {
		return path.Clean(strings.TrimPrefix(target, "/")), true
	}
	return path.Join(dir, target), true
}
