package main

import (
	"fmt"
	"strings"

	"google.golang.org/protobuf/compiler/protogen"

	"telephone.computer/tools/internal/lang"
)

// generateClient writes CoreAPI.swift: the protocol with one function per method, the client that calls the
// core through a transport, and the fake that previews and tests set closures on. The lifecycle service and the
// platform host follow, each as a type of its own.
func (swift) generateClient(a *api) (string, string) {
	api, live, fake := generateSwiftMembers(a.methods)
	return "CoreAPI.swift", fmt.Sprintf(`%s

import Foundation

/// CoreAPI is everything the screens call on the core, in process. CoreAPIClient calls the real core through a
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
%s%s`, formatHeader("//"), api, live, fake, generateSwiftLifecycle(a), generateSwiftHost(a))
}

// generateSwiftLifecycle writes the lifecycle service's side in Swift as a protocol, client and fake of its own, apart
// from CoreAPI, so only the code that is handed it can start or stop the core's machinery.
func generateSwiftLifecycle(a *api) string {
	if len(a.lifecycle) == 0 {
		return ""
	}
	service := string(a.lifecycle[0].Parent.Desc.Name())
	api, live, fake := generateSwiftLifecycleMembers(a.lifecycle)
	return fmt.Sprintf(`
%[1]spublic protocol %[2]s: Sendable {
%[3]s}

/// %[2]sClient calls the core through a transport, encoding each request and decoding each answer.
public struct %[2]sClient: %[2]s {
    let transport: any CoreTransport

    public init(transport: any CoreTransport) {
        self.transport = transport
    }
%[4]s}

/// Fake%[2]s records each call in handOffs as its method is called, then answers it with its closure. A closure left
/// unset fails with CoreAPIError.unimplemented.
public struct Fake%[2]s: %[2]s {
    public let handOffs = HandOffLog()

    public init() {}
%[5]s}
`, lang.FormatDoc(string(a.lifecycle[0].Parent.Comments.Leading), "", "///"), service, api, live, fake)
}

// generateSwiftLifecycleMembers writes the lifecycle service's methods in Swift. Each hands its call to the transport
// before it returns and returns the answer to come, since the core orders these calls by when it receives them (RFC
// §5.5): a method that cannot suspend cannot be overtaken between its caller's decision and the hand-off. The fake's
// methods record the hand-off as they are called and answer from their closures, which may hold the answer back.
func generateSwiftLifecycleMembers(methods []*method) (api, live, fake string) {
	var apiB, liveB, fakeB strings.Builder
	for _, m := range methods {
		input := formatTypeName(m.Input.Desc) + "()"
		if len(m.Input.Fields) > 0 {
			input = "request"
		}
		output := formatTypeName(m.Output.Desc)
		ret, discard := output, ""
		if len(m.Output.Fields) == 0 {
			ret, discard = "Void", ".map { _ in }"
		}
		sig := formatSwiftSignature(m, "", "CoreAnswer<"+ret+">")
		fmt.Fprintf(&apiB, "%s    %s\n", lang.FormatDoc(string(m.Comments.Leading), "    ", "///"), sig)
		fmt.Fprintf(&liveB, "\n    public %s {\n        transport.handOver(%q, %s, %s.self)%s\n    }\n", sig,
			formatClientProcedure(m.Method), input, output, discard)
		_, arg, closure, ignore := formatSwiftParameters(m)
		fmt.Fprintf(&fakeB, "\n    public var %s: @Sendable %s async throws -> %s = { %sthrow CoreAPIError.unimplemented(%q) }\n"+
			"    public %s {\n        handOffs.record(%q)\n        return CoreAnswer { try await %s(%s) }\n    }\n",
			m.fake, closure, ret, ignore, m.name, sig, m.name, m.fake, arg)
	}
	return apiB.String(), liveB.String(), fakeB.String()
}

// generateSwiftMembers writes a service's methods in Swift: its protocol's requirements, the client's functions and the
// fake's closures.
func generateSwiftMembers(methods []*method) (api, live, fake string) {
	var apiB, liveB, fakeB strings.Builder
	for _, m := range methods {
		input := formatTypeName(m.Input.Desc) + "()"
		if len(m.Input.Fields) > 0 {
			input = "request"
		}
		fail := fmt.Sprintf("throw CoreAPIError.unimplemented(%q)", m.name)
		effects, ret := " async throws", "Void"
		body := fmt.Sprintf("try await transport.unary(%q, %s, %s.self)", formatClientProcedure(m.Method), input, formatTypeName(m.Output.Desc))
		switch {
		case m.row != nil:
			effects, ret = "", "AsyncThrowingStream<Observed<"+formatTypeName(m.row.Desc)+">, any Error>"
			body = fmt.Sprintf("transport.observe(%q, %s, %s.self)", formatClientProcedure(m.Method), input, formatTypeName(m.Output.Desc))
			fail = ".failed(" + strings.TrimPrefix(fail, "throw ") + ")"
		case len(m.Output.Fields) > 0:
			ret = formatTypeName(m.Output.Desc)
		default:
			body = "_ = " + body
		}
		sig, member := generateSwiftMember(m, effects, ret, fail)
		fmt.Fprintf(&apiB, "%s    %s\n", lang.FormatDoc(string(m.Comments.Leading), "    ", "///"), sig)
		fmt.Fprintf(&liveB, "\n    public %s {\n        %s\n    }\n", sig, body)
		fakeB.WriteString(member)
	}
	return apiB.String(), liveB.String(), fakeB.String()
}

// generateSwiftHost writes the platform host's side in Swift: the protocol the app implements, the dispatcher that
// answers the core's calls with it, and the fake that tests and previews set closures on. A method with an empty
// request takes no argument, and one with an empty answer returns nothing, as in CoreAPI.
func generateSwiftHost(a *api) string {
	if len(a.host) == 0 {
		return ""
	}
	var protocol, cases, fake strings.Builder
	for _, m := range a.host {
		out, decode, ret := formatTypeName(m.Output.Desc), "", "Void"
		if len(m.Input.Fields) > 0 {
			decode = formatTypeName(m.Input.Desc) + "(proto: &reader)"
		}
		if len(m.Output.Fields) > 0 {
			ret = out
		}
		sig, member := generateSwiftMember(m, " throws", ret, fmt.Sprintf("throw CoreAPIError.unimplemented(%q)", m.name))
		call := fmt.Sprintf("try %s(%s)", m.name, decode)
		answer := "return " + call + ".encoded()"
		if ret == "Void" {
			answer = call + "\n            return " + out + "().encoded()"
		}
		fmt.Fprintf(&protocol, "%s    %s\n", lang.FormatDoc(string(m.Comments.Leading), "    ", "///"), sig)
		fmt.Fprintf(&cases, "        case %q:\n", formatClientProcedure(m.Method))
		if decode != "" {
			cases.WriteString("            var reader = ProtoReader(request)\n")
		}
		fmt.Fprintf(&cases, "            %s\n", answer)
		fake.WriteString(member)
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
`, lang.FormatDoc(string(a.host[0].Parent.Comments.Leading), "", "///"), protocol.String(), cases.String(), fake.String())
}

// swiftTry is what calls a function with each of generateSwiftMember's effects.
var swiftTry = map[string]string{" async throws": "try await ", " throws": "try ", "": ""}

// generateSwiftMember returns a method's signature in Swift, and its fake's member: the closure that answers the method
// and the method that calls it. effects are the method's: " async throws", " throws", or "" for one that returns a
// stream. ret is its result, Void for none, and fail what the fake does while the closure is unset. A method with an
// empty request takes no argument.
func generateSwiftMember(m *method, effects, ret, fail string) (sig, fake string) {
	_, arg, closure, ignore := formatSwiftParameters(m)
	sig = formatSwiftSignature(m, effects, ret)
	fake = fmt.Sprintf("\n    public var %s: @Sendable %s%s -> %s = { %s%s }\n    public %s { %s%s(%s) }\n",
		m.fake, closure, effects, ret, ignore, fail, sig, swiftTry[effects], m.fake, arg)
	return sig, fake
}

// formatSwiftSignature returns a method's signature in Swift, with generateSwiftMember's effects and ret.
func formatSwiftSignature(m *method, effects, ret string) string {
	param, _, _, _ := formatSwiftParameters(m)
	sig := fmt.Sprintf("func %s(%s)%s", m.name, param, effects)
	if ret != "Void" {
		sig += " -> " + ret
	}
	return sig
}

// formatSwiftParameters returns how a method takes its request in Swift: its parameter, the argument that passes it on,
// its fake's closure's parameter list, and what that closure's default ignores. A method with an empty request takes
// none.
func formatSwiftParameters(m *method) (param, arg, closure, ignore string) {
	if len(m.Input.Fields) == 0 {
		return "", "", "()", ""
	}
	in := formatTypeName(m.Input.Desc)
	return "_ request: " + in, "request", "(" + in + ")", "_ in "
}

// formatClientProcedure is a method's name on the transport, as Connect spells it.
func formatClientProcedure(m *protogen.Method) string {
	return "/" + string(m.Parent.Desc.FullName()) + "/" + string(m.Desc.Name())
}

// formatClientProcedureConst is the name of the Go constant that holds a method's procedure: the core's, which
// golang.go writes, and a server API's, which protoc-gen-connect-go writes in its Connect package.
func formatClientProcedureConst(m *protogen.Method) string {
	return m.Parent.GoName + m.GoName + "Procedure"
}

// generateClient writes CoreAPI.kt: the interface, the client and the fake, as Swift has them.
func (k kotlin) generateClient(a *api) (string, string) {
	api, live, fake := generateKotlinMembers(a.methods)
	return lang.FormatKotlinPath(k.pkg, "CoreAPI.kt"), fmt.Sprintf(`%s

package %s

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

// CoreAPI is everything the screens call on the core, in process. CoreAPIClient calls the real core through a
// CoreTransport; FakeCoreAPI answers from functions, for previews and tests.
interface CoreAPI {
%s}

// CoreAPIClient calls the core through a transport, encoding each request and decoding each answer.
class CoreAPIClient(private val transport: CoreTransport) : CoreAPI {%s}

// FakeCoreAPI answers each call with its function. A function left unset fails with CoreAPIException.Unimplemented.
class FakeCoreAPI : CoreAPI {%s}
%s%s`, formatHeader("//"), k.pkg, api, live, fake, generateKotlinLifecycle(a), generateKotlinHost(a))
}

// generateKotlinLifecycle writes the lifecycle service's side in Kotlin, as generateSwiftLifecycle does in Swift.
func generateKotlinLifecycle(a *api) string {
	if len(a.lifecycle) == 0 {
		return ""
	}
	service := string(a.lifecycle[0].Parent.Desc.Name())
	api, live, fake := generateKotlinMembers(a.lifecycle)
	return fmt.Sprintf(`
%[1]sinterface %[2]s {
%[3]s}

// %[2]sClient calls the core through a transport, encoding each request and decoding each answer.
class %[2]sClient(private val transport: CoreTransport) : %[2]s {%[4]s}

// Fake%[2]s answers each call with its function. A function left unset fails with CoreAPIException.Unimplemented.
class Fake%[2]s : %[2]s {%[5]s}
`, lang.FormatDoc(string(a.lifecycle[0].Parent.Comments.Leading), "", "//"), service, api, live, fake)
}

// generateKotlinMembers writes a service's methods in Kotlin: its interface's members, the client's overrides and the
// fake's functions.
func generateKotlinMembers(methods []*method) (api, live, fake string) {
	var apiB, liveB, fakeB strings.Builder
	for _, m := range methods {
		in, out := formatTypeName(m.Input.Desc), formatTypeName(m.Output.Desc)
		value := in
		if len(m.Input.Fields) > 0 {
			value = "request"
		}
		failure := fmt.Sprintf("throw CoreAPIException.Unimplemented(%q)", m.name)
		suspend, ret := "suspend ", "Unit"
		body := fmt.Sprintf("transport.unary(%q, %s, %s, %s)", formatClientProcedure(m.Method), value, in, out)
		switch {
		case m.row != nil:
			suspend, ret, failure = "", "Flow<Observed<"+formatTypeName(m.row.Desc)+">>", "flow { "+failure+" }"
			body = fmt.Sprintf("transport.observe(%q, %s, %s, %s)", formatClientProcedure(m.Method), value, in, out)
		case len(m.Output.Fields) > 0:
			ret = out
		}
		sig, member := generateKotlinMember(m, suspend, ret, failure)
		if ret == "Unit" {
			body = fmt.Sprintf("override %s {\n        %s\n    }", sig, body)
		} else {
			body = fmt.Sprintf("override %s =\n        %s", sig, body)
		}
		fmt.Fprintf(&apiB, "%s    %s\n", lang.FormatDoc(string(m.Comments.Leading), "    ", "//"), sig)
		fmt.Fprintf(&liveB, "\n    %s\n", body)
		fakeB.WriteString(member)
	}
	return apiB.String(), liveB.String(), fakeB.String()
}

// generateKotlinHost writes the platform host's side in Kotlin, as generateSwiftHost does in Swift.
func generateKotlinHost(a *api) string {
	if len(a.host) == 0 {
		return ""
	}
	var iface, cases, fake strings.Builder
	for _, m := range a.host {
		out, decode, ret := formatTypeName(m.Output.Desc), "", "Unit"
		if len(m.Input.Fields) > 0 {
			decode = formatTypeName(m.Input.Desc) + ".read(ProtoReader(request))"
		}
		if len(m.Output.Fields) > 0 {
			ret = out
		}
		sig, member := generateKotlinMember(m, "", ret, fmt.Sprintf("throw CoreAPIException.Unimplemented(%q)", m.name))
		call := fmt.Sprintf("%s(%s)", m.name, decode)
		answer := fmt.Sprintf("encode(%s, %s)", call, out)
		if ret == "Unit" {
			answer = fmt.Sprintf("{\n            %s\n            encode(%s, %s)\n        }", call, out, out)
		}
		fmt.Fprintf(&iface, "%s    %s\n", lang.FormatDoc(string(m.Comments.Leading), "    ", "//"), sig)
		fmt.Fprintf(&cases, "        %q -> %s\n", formatClientProcedure(m.Method), answer)
		fake.WriteString(member)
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
`, lang.FormatDoc(string(a.host[0].Parent.Comments.Leading), "", "//"), iface.String(), cases.String(), fake.String())
}

// generateKotlinMember returns a method's signature in Kotlin, and its fake's member: the function that answers the
// method and the override that calls it. effects are the method's: "suspend ", or "" for one that returns a flow or
// answers the core. ret is its result, Unit for none, and fail what the fake does while the function is unset. A method
// with an empty request takes no argument.
func generateKotlinMember(m *method, effects, ret, fail string) (sig, fake string) {
	param, arg, params := "", "", "()"
	if len(m.Input.Fields) > 0 {
		in := formatTypeName(m.Input.Desc)
		param, arg, params = "request: "+in, "request", "("+in+")"
	}
	sig = fmt.Sprintf("%sfun %s(%s)", effects, m.name, param)
	if ret != "Unit" {
		sig += ": " + ret
	}
	fake = fmt.Sprintf("\n    var %s: %s%s -> %s = { %s }\n\n    override %s = %s(%s)\n",
		m.fake, effects, params, ret, fail, sig, m.fake, arg)
	return sig, fake
}
