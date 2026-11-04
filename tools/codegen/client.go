package main

import (
	"fmt"
	"strings"

	"google.golang.org/protobuf/compiler/protogen"

	"telephone.computer/tools/codegen/lang"
)

// client writes CoreAPI.swift: the protocol with one function per method, the client that calls the core through a
// transport, and the fake that previews and tests set closures on.
func (swift) client(a *api) (string, string) {
	var api, live, fake strings.Builder
	for _, m := range a.methods {
		param, arg, input, closure := "", "", typeName(m.Input.Desc)+"()", "()"
		if len(m.Input.Fields) > 0 {
			param, arg, input, closure = "_ request: "+typeName(m.Input.Desc), "request", "request", "("+typeName(m.Input.Desc)+")"
		}
		fail := fmt.Sprintf("throw CoreAPIError.unimplemented(%q)", m.name)
		effects, ret, try := " async throws", "Void", "try await "
		body := fmt.Sprintf("try await transport.unary(%q, %s, %s.self)", procedure(m.Method), input, typeName(m.Output.Desc))
		switch {
		case m.row != nil:
			effects, ret, try = "", "AsyncThrowingStream<Observed<"+typeName(m.row.Desc)+">, any Error>", ""
			body = fmt.Sprintf("transport.observe(%q, %s, %s.self)", procedure(m.Method), input, typeName(m.Output.Desc))
			fail = ".failed(" + strings.TrimPrefix(fail, "throw ") + ")"
		case len(m.Output.Fields) > 0:
			ret = typeName(m.Output.Desc)
		default:
			body = "_ = " + body
		}
		sig := fmt.Sprintf("func %s(%s)%s", m.name, param, effects)
		if ret != "Void" {
			sig += " -> " + ret
		}
		on, ignore := "on"+strings.ToUpper(m.name[:1])+m.name[1:], ""
		if arg != "" {
			ignore = "_ in "
		}
		fmt.Fprintf(&api, "%s    %s\n", lang.Doc(string(m.Comments.Leading), "    ", "///"), sig)
		fmt.Fprintf(&live, "\n    public %s {\n        %s\n    }\n", sig, body)
		fmt.Fprintf(&fake, "    public var %s: @Sendable %s%s -> %s = { %s%s }\n", on, closure, effects, ret, ignore, fail)
		fmt.Fprintf(&fake, "    public %s { %s%s(%s) }\n\n", sig, try, on, arg)
	}
	return "CoreAPI.swift", fmt.Sprintf(`%s

import Foundation

/// CoreAPI is everything the apps call on the core, in process. CoreAPIClient calls the real core through a
/// CoreTransport; FakeCoreAPI answers from closures, for previews and tests.
public protocol CoreAPI: Sendable {
%s}

/// CoreAPIClient calls the core through a transport, encoding each request and decoding each answer.
public struct CoreAPIClient: CoreAPI {
    let transport: any CoreTransport

    public init(transport: any CoreTransport) {
        self.transport = transport
    }
%s}

/// FakeCoreAPI answers each call with its closure. A closure left unset fails with CoreAPIError.unimplemented.
public struct FakeCoreAPI: CoreAPI {
    public init() {}

%s}
`, header("//"), api.String(), live.String(), strings.TrimSuffix(fake.String(), "\n"))
}

// procedure is a method's name on the transport, as Connect spells it.
func procedure(m *protogen.Method) string {
	return "/" + string(m.Parent.Desc.FullName()) + "/" + string(m.Desc.Name())
}

// client writes CoreAPI.kt: the interface, the client and the fake, as Swift has them.
func (k kotlin) client(a *api) (string, string) {
	var api, live, fake strings.Builder
	for _, m := range a.methods {
		in, out := typeName(m.Input.Desc), typeName(m.Output.Desc)
		param, arg, value, params := "", "", in, "()"
		if len(m.Input.Fields) > 0 {
			param, arg, value, params = "request: "+in, "request", "request", "("+in+")"
		}
		fail := fmt.Sprintf("throw CoreAPIException.Unimplemented(%q)", m.name)
		suspend, ret := "suspend ", "Unit"
		body := fmt.Sprintf("transport.unary(%q, %s, %s, %s)", procedure(m.Method), value, in, out)
		switch {
		case m.row != nil:
			suspend, ret, fail = "", "Flow<Observed<"+typeName(m.row.Desc)+">>", "flow { "+fail+" }"
			body = fmt.Sprintf("transport.observe(%q, %s, %s, %s)", procedure(m.Method), value, in, out)
		case len(m.Output.Fields) > 0:
			ret = out
		}
		sig := fmt.Sprintf("%sfun %s(%s)", suspend, m.name, param)
		if ret == "Unit" {
			body = fmt.Sprintf("override %s {\n        %s\n    }", sig, body)
		} else {
			sig += ": " + ret
			body = fmt.Sprintf("override %s =\n        %s", sig, body)
		}
		on := "on" + strings.ToUpper(m.name[:1]) + m.name[1:]
		fmt.Fprintf(&api, "%s    %s\n", lang.Doc(string(m.Comments.Leading), "    ", "//"), sig)
		fmt.Fprintf(&live, "\n    %s\n", body)
		fmt.Fprintf(&fake, "\n    var %s: %s%s -> %s = { %s }\n\n    override %s = %s(%s)\n", on, suspend, params, ret,
			fail, sig, on, arg)
	}
	return lang.KotlinPath(k.pkg, "CoreAPI.kt"), fmt.Sprintf(`%s

package %s

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

// CoreAPI is everything the apps call on the core, in process. CoreAPIClient calls the real core through a
// CoreTransport; FakeCoreAPI answers from functions, for previews and tests.
interface CoreAPI {
%s}

// CoreAPIClient calls the core through a transport, encoding each request and decoding each answer.
class CoreAPIClient(private val transport: CoreTransport) : CoreAPI {%s}

// FakeCoreAPI answers each call with its function. A function left unset fails with CoreAPIException.Unimplemented.
class FakeCoreAPI : CoreAPI {%s}
`, header("//"), k.pkg, api.String(), live.String(), fake.String())
}
