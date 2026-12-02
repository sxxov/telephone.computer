// Package out is where the server links it from: TestUnanalysed moves this folder out of the repository and leaves a
// symlink named out here. The go command names its files by the symlink's path, inside the root.
package out // want "linked"
