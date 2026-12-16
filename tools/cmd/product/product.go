package main

import (
	"context"
	"errors"
	"fmt"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"telephone.computer/tools/internal/command"
)

// The products whose server product reads, by their file names: the built iOS app's Info.plist, whose
// TelephoneServer the app reads, and an Android variant's generated BuildConfig, whose SERVER_URL it reads.
const (
	plist       = "Info.plist"
	plistKey    = "TelephoneServer"
	buildConfig = "BuildConfig.java"
	configField = "SERVER_URL"
)

// verdict is what a product carries and whether an app build may carry it.
type verdict struct {
	// key names what the product carries the server in: plistKey or configField.
	key string
	// server is the URL it carries, or "" when it carries none.
	server string
	// refusal is why the build may not carry it, or "" when it may.
	refusal string
	// allowed is why it may, when it may.
	allowed string
}

// judge reads the server the product at path carries, by its file name (plist or buildConfig), and whether a build may
// carry it (allowed): ours is [env]'s TELEPHONE_SERVER, and dev says the product is a dev build's. Anything the product
// holds that judge cannot read as one URL is a refusal: a missing product or key, a value that is not a string or not
// one literal. An error is a product judge has no reader for.
func judge(ctx context.Context, verbose func(string), path, ours string, dev bool) (verdict, error) {
	var (
		v      = verdict{key: configField}
		server string
		err    error
	)
	switch filepath.Base(path) {
	case plist:
		v.key = plistKey
		server, err = readPlistServer(ctx, verbose, path)
	case buildConfig:
		server, err = buildConfigServer(path)
	default:
		return verdict{}, fmt.Errorf("%s is neither an app's built %s nor a variant's generated %s", path, plist,
			buildConfig)
	}
	if err != nil {
		v.refusal = "carries no " + v.key + " product can read: " + err.Error()
		return v, nil
	}
	v.server = server
	var why string
	if v.allowed, why = judgeServer(server, ours, dev); why != "" {
		v.refusal = "carries " + v.key + " " + server + ": " + why
	}
	return v, nil
}

// judgeServer returns why an app build may talk to the server at raw, or else refusal, why it may not. Every build may
// talk to ours, [env]'s TELEPHONE_SERVER (staging-v3), when that is https to a host. A dev build alone may instead talk
// to this Mac's loopback, by name or by address, over http or https, which dev:android's adb reverse carries a device's
// own loopback to. Nothing else: not another host, not the emulator's alias for the Mac, 10.0.2.2, which on a phone is
// whichever host on its network holds that address, and not a LAN address.
func judgeServer(raw, ours string, dev bool) (why, refusal string) {
	u, err := url.Parse(raw)
	server, ourErr := url.Parse(ours)
	tls := ourErr == nil && server.Scheme == "https" && server.Host != ""
	switch {
	case err != nil:
		return "", "no URL: " + err.Error()
	case raw == ours && tls:
		return "[env]'s TELEPHONE_SERVER, over https", ""
	case dev && (u.Scheme == "http" || u.Scheme == "https") && isLoopback(u):
		return "this Mac's loopback, which a dev build alone may talk to", ""
	case raw == ours:
		return "", "[env]'s TELEPHONE_SERVER is not https"
	case dev:
		return "", "a dev build talks to [env]'s TELEPHONE_SERVER, " + ours + ", or to this Mac's loopback alone"
	default:
		return "", "an app build talks to [env]'s TELEPHONE_SERVER, " + ours + ", over https; a dev build alone may " +
			"talk to this Mac's loopback instead"
	}
}

// isLoopbackURL reports whether raw is a URL, over http or https, to this machine's loopback.
func isLoopbackURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && isLoopback(u)
}

// isLoopback reports whether u's host is this machine's loopback, by name or by address.
func isLoopback(u *url.URL) bool {
	if u.Hostname() == "localhost" {
		return true
	}
	addr, err := netip.ParseAddr(u.Hostname())
	return err == nil && addr.Unmap().IsLoopback()
}

// readPlistServer reads the plistKey string of the property list at path, binary or XML, as plutil, Apple's own reader,
// reads it: the reader Bundle uses in the app. A missing key or a value of another type fails.
func readPlistServer(ctx context.Context, verbose func(string), path string) (string, error) {
	args := []string{"-extract", plistKey, "raw", "-expect", "string", "-o", "-", path}
	verbose(command.FormatLine(append([]string{"plutil"}, args...)...))
	out, err := command.CaptureOutput(ctx, command.Spec{}, "plutil", args...)
	if err != nil {
		var failed *command.Error
		if errors.As(err, &failed) && failed.Stderr != "" {
			// plutil names the file, then why.
			_, why, _ := strings.Cut(failed.Stderr, path+": ")
			return "", errors.New(why)
		}
		return "", err
	}
	return strings.TrimSuffix(string(out), "\n"), nil
}

// configLine is the line AGP writes for a String field of BuildConfig whose value is one string literal with no escape:
// a URL needs none, and a \u escape is read by javac before the literal is, so only a plain literal reads the same in
// Java as here.
var configLine = regexp.MustCompile(`^\s*public static final String ` + configField + ` = "([^"\\]*)";\s*$`)

// fieldName finds configField as a Java identifier, not as part of a longer one.
var fieldName = regexp.MustCompile(`\b` + configField + `\b`)

// buildConfigServer is the configField a generated BuildConfig.java at path declares: its one line that names the
// field, which must be configLine.
func buildConfigServer(path string) (string, error) {
	src, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	var named []string
	for _, line := range strings.Split(string(src), "\n") {
		if fieldName.MatchString(line) {
			named = append(named, line)
		}
	}
	if len(named) != 1 {
		return "", fmt.Errorf("%d lines name %s, not one", len(named), configField)
	}
	m := configLine.FindStringSubmatch(named[0])
	if m == nil {
		return "", fmt.Errorf("its line is not a String field of one plain literal: %s", strings.TrimSpace(named[0]))
	}
	return m[1], nil
}
