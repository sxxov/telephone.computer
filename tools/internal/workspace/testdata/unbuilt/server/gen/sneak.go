// Package gen is where the server links it from: TestUnanalysed moves this folder under testdata/ and leaves a symlink
// named gen here, which the go command's patterns do not follow.
package gen // want "linked"
