package written

import "path"

const root = "telephone.computer"

const door = root + "/server/authz" // want `"telephone.computer/server/authz" names a path of ours`

var folder = "server/llm" // want `"server/llm" names a path of ours`

var function = "(*server/llm.Gateway).post" // want `"\(\*server/llm.Gateway\).post" names a path of ours`

var trailing = "ios/" // want `"ios/" names a path of ours`

// A named constant is reported where its value is written, not where it is used.
var uses = []string{door, root}

// A rule's own name, a word, is no path, though a folder may bear it.
var words = []string{"core", "server", path.Join("tools", "lint")}

var others = []string{"net/http.DefaultTransport", "golang.org/x/tools", "/Packages/Features", "server/llm holds it"}
