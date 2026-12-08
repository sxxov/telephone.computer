// Package networks reports branches on a network's name, or on one network's address format, outside
// scope.NetworkSpecific. Every network reaches the core as bridgev2 events and per-chat capabilities, so code above
// core/networks decides by capability, never by network: not by "whatsapp", not by a WhatsApp JID's "@g.us", and not
// by a lookup in a map keyed by either.
package networks

import (
	"go/ast"
	"go/constant"
	"go/token"
	"go/types"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports comparisons, switch cases, strings tests, map keys and map lookups that name a network, a network's
// address format or a Network value, in product code outside scope.NetworkSpecific.
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "networks",
	Doc:  "reports branches on a network's name outside core/networks and core/replay: decide by capability",
	Run:  run,
})

// networkIDs are mautrix bridges' network ids, compared without case.
var networkIDs = map[string]bool{
	"whatsapp": true, "instagram": true, "messenger": true, "facebook": true, "meta": true, "signal": true,
	"telegram": true, "gmessages": true, "googlechat": true, "imessage": true, "slack": true, "discord": true,
	"twitter": true, "linkedin": true, "bluesky": true,
}

// servers are the server parts of WhatsApp JIDs: a user, a group, a legacy user, a hidden user (lid), a channel and a
// broadcast list. A constant ending in @ and one tests which network, or which kind of WhatsApp chat, an id is; so does
// one equal to a server, except the servers that are also ordinary words.
var servers = []string{"s.whatsapp.net", "g.us", "c.us", "lid", "newsletter", "broadcast"}

var wordServers = map[string]bool{"lid": true, "broadcast": true, "newsletter": true}

// stringTests are the strings functions that compare.
var stringTests = map[string]bool{
	"strings.EqualFold": true, "strings.Contains": true, "strings.HasPrefix": true, "strings.HasSuffix": true,
	"strings.Index": true, "strings.Compare": true,
}

const message = "branches on a network outside core/networks: decide by the chat's capabilities"

func run(pass *analysis.Pass) (any, error) {
	if scope.IsUnder(pass.Pkg.Path(), scope.NetworkSpecific...) {
		return nil, nil
	}
	for _, file := range pass.Files {
		if scope.IsGeneratedFile(pass, file) {
			continue
		}
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.BinaryExpr:
				if (node.Op == token.EQL || node.Op == token.NEQ) && (isNetwork(pass, node.X) || isNetwork(pass, node.Y)) {
					pass.Reportf(node.Pos(), message)
				}
			case *ast.SwitchStmt:
				checkSwitch(pass, node)
			case *ast.CompositeLit:
				checkMapKeys(pass, node)
			case *ast.IndexExpr:
				checkLookup(pass, node)
			case *ast.CallExpr:
				if fn, ok := typeutil.Callee(pass.TypesInfo, node).(*types.Func); ok && stringTests[fn.FullName()] {
					for _, arg := range node.Args {
						if isName(pass, arg) {
							pass.Reportf(node.Pos(), message)
							break
						}
					}
				}
			}
			return true
		})
	}
	return nil, nil
}

func checkSwitch(pass *analysis.Pass, stmt *ast.SwitchStmt) {
	if stmt.Tag == nil {
		return
	}
	if isNetworkType(pass.TypesInfo.TypeOf(stmt.Tag)) {
		pass.Reportf(stmt.Pos(), message)
		return
	}
	for _, clause := range stmt.Body.List {
		for _, expr := range clause.(*ast.CaseClause).List {
			if isName(pass, expr) {
				pass.Reportf(expr.Pos(), message)
			}
		}
	}
}

// checkMapKeys reports each key of a map literal that names a network (isKey): the map is a branch on it, taken by
// lookup.
func checkMapKeys(pass *analysis.Pass, lit *ast.CompositeLit) {
	if _, ok := names.FindCoreType(pass.TypesInfo.TypeOf(lit)).(*types.Map); !ok {
		return
	}
	for _, elt := range lit.Elts {
		if kv, ok := elt.(*ast.KeyValueExpr); ok && isKey(pass, kv.Key) {
			pass.Reportf(kv.Key.Pos(), message)
		}
	}
}

// checkLookup reports a map's lookup, or a write to it, at a key that names a network (isKey), and any lookup in a
// map keyed by a Network type.
func checkLookup(pass *analysis.Pass, index *ast.IndexExpr) {
	typ := pass.TypesInfo.TypeOf(index.X)
	if typ == nil {
		return
	}
	m, ok := names.FindCoreType(typ).(*types.Map)
	if ok && (isKey(pass, index.Index) || isNetworkType(m.Key())) {
		pass.Reportf(index.Pos(), message)
	}
}

// isNetwork reports whether expr is a network's name or has a Network type of ours.
func isNetwork(pass *analysis.Pass, expr ast.Expr) bool {
	return isName(pass, expr) || isNetworkType(pass.TypesInfo.TypeOf(expr))
}

// isKey reports whether expr, a map's key, names a network: a network's name, a Network value, or a server alone
// ("g.us", "@lid"). A whole address ("aisha@s.whatsapp.net") keys one chat or person, so a map of them is data.
func isKey(pass *analysis.Pass, expr ast.Expr) bool {
	if isNetworkType(pass.TypesInfo.TypeOf(expr)) {
		return true
	}
	text, ok := readLowerString(pass, expr)
	return ok && (networkIDs[text] || isServer(text))
}

// isName reports whether expr is a string constant equal to a network's name, or naming a WhatsApp address format: a
// server, or an address on one.
func isName(pass *analysis.Pass, expr ast.Expr) bool {
	text, ok := readLowerString(pass, expr)
	if !ok {
		return false
	}
	for _, server := range servers {
		if strings.HasSuffix(text, "@"+server) {
			return true
		}
	}
	return networkIDs[text] || isServer(text)
}

// isServer reports whether text is a server alone: one that is no ordinary word, or any one after an @.
func isServer(text string) bool {
	for _, server := range servers {
		if text == "@"+server || text == server && !wordServers[server] {
			return true
		}
	}
	return false
}

// readLowerString returns expr's value in lower case, when it is a string constant.
func readLowerString(pass *analysis.Pass, expr ast.Expr) (string, bool) {
	value := pass.TypesInfo.Types[expr].Value
	if value == nil || value.Kind() != constant.String {
		return "", false
	}
	return strings.ToLower(constant.StringVal(value)), true
}

// isNetworkType reports whether typ is a type of ours named Network, such as the generated enum.
func isNetworkType(typ types.Type) bool {
	named, ok := types.Unalias(typ).(*types.Named)
	return ok && named.Obj().Name() == "Network" && named.Obj().Pkg() != nil &&
		scope.IsUnder(named.Obj().Pkg().Path(), scope.Root)
}
