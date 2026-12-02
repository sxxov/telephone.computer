// Package layout holds the arch tests of where code goes (proposal 0029): beside code sit only unit tests of one of
// its files, shared/ holds only what the core and the server both import, and every service of schema/ is mounted
// once. What the tree breaks of them today is tools/baselines/layout.txt, which only shrinks. To add a rule: the
// add-tool-test recipe.
package layout
