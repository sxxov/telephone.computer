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
%s`, header("//"), api.String(), live.String(), strings.TrimSuffix(fake.String(), "\n"), swiftHost(a))
}

// swiftHost writes the platform host's side in Swift: the protocol the app implements, the dispatcher that answers the
// core's calls with it, and the fake that tests and previews set closures on. A method with an empty request takes no
// argument, and one with an empty answer returns nothing, as in CoreAPI.
func swiftHost(a *api) string {
	if len(a.host) == 0 {
		return ""
	}
	var protocol, cases, fake strings.Builder
	for _, m := range a.host {
		in, out := typeName(m.Input.Desc), typeName(m.Output.Desc)
		param, decode, arg, closure, ignore := "", "", "", "()", ""
		if len(m.Input.Fields) > 0 {
			param, decode, arg, closure, ignore = "_ request: "+in, in+"(proto: &reader)", "request", "("+in+")", "_ in "
		}
		sig, call := fmt.Sprintf("func %s(%s) throws", m.name, param), fmt.Sprintf("try %s(%s)", m.name, decode)
		answer, ret := "return "+call+".encoded()", "Void"
		if len(m.Output.Fields) > 0 {
			sig += " -> " + out
			ret = out
		} else {
			answer = call + "\n            return " + out + "().encoded()"
		}
		fmt.Fprintf(&protocol, "%s    %s\n", lang.Doc(string(m.Comments.Leading), "    ", "///"), sig)
		fmt.Fprintf(&cases, "        case %q:\n", procedure(m.Method))
		if decode != "" {
			cases.WriteString("            var reader = ProtoReader(request)\n")
		}
		fmt.Fprintf(&cases, "            %s\n", answer)
		on := "on" + strings.ToUpper(m.name[:1]) + m.name[1:]
		fmt.Fprintf(&fake, "\n    public var %s: @Sendable %s throws -> %s = { %sthrow CoreAPIError.unimplemented(%q) }\n",
			on, closure, ret, ignore, m.name)
		fmt.Fprintf(&fake, "    public %s { try %s(%s) }\n", sig, on, arg)
	}
	return fmt.Sprintf(`
%spublic protocol PlatformHost: Sendable {
%s}

extension PlatformHost {
    /// Answers one call of the core: decodes the request, calls the method and encodes its answer. The app binding's
    /// host calls it with what the core passed.
    public func answer(_ method: String, _ request: Data) throws -> Data {
        switch method {
%s        default:
            throw CoreAPIError.malformed("unknown method " + method)
        }
    }
}

/// FakePlatformHost answers each call with its closure. A closure left unset fails with CoreAPIError.unimplemented.
public struct FakePlatformHost: PlatformHost {
    public init() {}
%s}
`, lang.Doc(string(a.host[0].Parent.Comments.Leading), "", "///"), protocol.String(), cases.String(), fake.String())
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
%s`, header("//"), k.pkg, api.String(), live.String(), fake.String(), kotlinHost(a))
}

// kotlinHost writes the platform host's side in Kotlin, as swiftHost does in Swift.
func kotlinHost(a *api) string {
	if len(a.host) == 0 {
		return ""
	}
	var iface, cases, fake strings.Builder
	for _, m := range a.host {
		in, out := typeName(m.Input.Desc), typeName(m.Output.Desc)
		param, decode, arg, params := "", "", "", "()"
		if len(m.Input.Fields) > 0 {
			param, decode, arg, params = "request: "+in, in+".read(ProtoReader(request))", "request", "("+in+")"
		}
		sig, call, ret := fmt.Sprintf("fun %s(%s)", m.name, param), fmt.Sprintf("%s(%s)", m.name, decode), "Unit"
		answer := fmt.Sprintf("encode(%s, %s)", call, out)
		if len(m.Output.Fields) > 0 {
			sig += ": " + out
			ret = out
		} else {
			answer = fmt.Sprintf("{\n            %s\n            encode(%s, %s)\n        }", call, out, out)
		}
		fmt.Fprintf(&iface, "%s    %s\n", lang.Doc(string(m.Comments.Leading), "    ", "//"), sig)
		fmt.Fprintf(&cases, "        %q -> %s\n", procedure(m.Method), answer)
		on := "on" + strings.ToUpper(m.name[:1]) + m.name[1:]
		fmt.Fprintf(&fake, "\n    var %s: %s -> %s = { throw CoreAPIException.Unimplemented(%q) }\n\n    override %s = %s(%s)\n",
			on, params, ret, m.name, sig, on, arg)
	}
	return fmt.Sprintf(`
%sinterface PlatformHost {
%s}

// answer answers one call of the core: it decodes the request, calls the method and encodes its answer. The app
// binding's host calls it with what the core passed.
fun PlatformHost.answer(method: String, request: ByteArray): ByteArray =
    when (method) {
%s        else -> throw CoreAPIException.Malformed("unknown method $method")
    }

// FakePlatformHost answers each call with its function. A function left unset fails with
// CoreAPIException.Unimplemented.
class FakePlatformHost : PlatformHost {%s}
`, lang.Doc(string(a.host[0].Parent.Comments.Leading), "", "//"), iface.String(), cases.String(), fake.String())
}
