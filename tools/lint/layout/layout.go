// Package layout holds the arch tests of where code goes (proposal 0029): beside code sit only unit tests of one of
// its files, shared/ holds only what the core and the server both import, and every service of schema/ is mounted
// once. A finding fails its test: a rule lands with the tree it judges clean. To add a rule: the add-tool-test recipe.
package layout
