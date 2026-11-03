// Package networkname reports branches on a network's name, or on one network's address format, outside core/networks.
// Every network reaches the core as bridgev2 events and per-chat capabilities, so code above core/networks decides by
// capability, never by network: not by "whatsapp", and not by a WhatsApp JID's "@g.us" either.
package networkname

import (
	"go/ast"
	"go/constant"
	"go/token"
	"go/types"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/analyzers/internal/scope"
)

// Analyzer reports comparisons, switch cases and strings tests against a network's name, a network's address format or
// a Network value, in product code outside core/networks.
var Analyzer = &analysis.Analyzer{
	Name: "networkname",
	Doc:  "reports branches on a network's name outside core/networks: decide by capability",
	Run:  run,
}

// names are mautrix bridges' network ids, compared without case.
var names = map[string]bool{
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
	if !scope.Product(pass) || scope.Under(pass.Pkg.Path(), scope.Root+"/core/networks") {
		return nil, nil
	}
	for _, file := range pass.Files {
		if ast.IsGenerated(file) {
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

// isNetwork reports whether expr is a network's name or has a Network type of ours.
func isNetwork(pass *analysis.Pass, expr ast.Expr) bool {
	return isName(pass, expr) || isNetworkType(pass.TypesInfo.TypeOf(expr))
}

// isName reports whether expr is a string constant equal to a network's name, or naming a WhatsApp address format.
func isName(pass *analysis.Pass, expr ast.Expr) bool {
	value := pass.TypesInfo.Types[expr].Value
	if value == nil || value.Kind() != constant.String {
		return false
	}
	text := strings.ToLower(constant.StringVal(value))
	if names[text] {
		return true
	}
	for _, server := range servers {
		if strings.HasSuffix(text, "@"+server) || text == server && !wordServers[server] {
			return true
		}
	}
	return false
}

// isNetworkType reports whether typ is a type of ours named Network, such as the generated enum.
func isNetworkType(typ types.Type) bool {
	named, ok := types.Unalias(typ).(*types.Named)
	return ok && named.Obj().Name() == "Network" && named.Obj().Pkg() != nil &&
		scope.Under(named.Obj().Pkg().Path(), scope.Root)
}
