package main

import (
	"fmt"
	"math"
	"path"
	"strings"

	"buf.build/gen/go/bufbuild/protovalidate/protocolbuffers/go/buf/validate"
	"google.golang.org/protobuf/compiler/protogen"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	apiv1 "telephone.computer/shared/gen/api/v1"
)

type planFact struct {
	seats                    uint32
	monthlyMemorisedMessages int64
	soldInStores             bool
}

// planFacts reads the options every Plan value states. Other enums carry no plan facts.
func planFacts(e *protogen.Enum) (map[*protogen.EnumValue]planFact, error) {
	if e.Desc.FullName() != "api.v1.Plan" {
		return nil, nil
	}
	facts := make(map[*protogen.EnumValue]planFact, len(e.Values))
	for _, v := range e.Values {
		opts := v.Desc.Options()
		for _, ext := range []protoreflect.ExtensionType{apiv1.E_Seats, apiv1.E_MonthlyMemorisedMessages, apiv1.E_SoldInStores} {
			if !proto.HasExtension(opts, ext) {
				return nil, fmt.Errorf("%s: missing (%s)", v.Desc.FullName(), ext.TypeDescriptor().FullName())
			}
		}
		fact := planFact{
			seats:                    proto.GetExtension(opts, apiv1.E_Seats).(uint32),
			monthlyMemorisedMessages: proto.GetExtension(opts, apiv1.E_MonthlyMemorisedMessages).(int64),
			soldInStores:             proto.GetExtension(opts, apiv1.E_SoldInStores).(bool),
		}
		if fact.seats > math.MaxInt32 {
			return nil, fmt.Errorf("%s: its seat count does not fit Kotlin's Int", v.Desc.FullName())
		}
		if fact.monthlyMemorisedMessages < 0 || (fact.soldInStores && fact.seats == 0) {
			return nil, fmt.Errorf("%s: a plan needs a nonnegative monthly quota and a seat limit if sold in stores", v.Desc.FullName())
		}
		facts[v] = fact
	}
	return facts, nil
}

// checkInviteLimit keeps Invite's protovalidate bound at the largest seat count sold in stores.
func checkInviteLimit(f protoreflect.FileDescriptor, facts map[*protogen.EnumValue]planFact) error {
	var largest uint32
	for _, fact := range facts {
		if fact.soldInStores {
			largest = max(largest, fact.seats)
		}
	}
	m := f.Messages().ByName("SpaceServiceInviteRequest")
	if m == nil {
		return fmt.Errorf("%s: missing SpaceServiceInviteRequest", f.Path())
	}
	emails := m.Fields().ByName("emails")
	if emails == nil {
		return fmt.Errorf("%s: missing emails", m.FullName())
	}
	rules := proto.GetExtension(emails.Options(), validate.E_Field).(*validate.FieldRules).GetRepeated()
	if !rules.HasMaxItems() || rules.GetMaxItems() != uint64(largest) {
		return fmt.Errorf("%s: max_items is %d, want %d (largest seat count sold in stores)",
			emails.FullName(), rules.GetMaxItems(), largest)
	}
	return nil
}

func writeGoPlan(gen *protogen.Plugin, files []*protogen.File) error {
	for _, f := range files {
		for _, e := range f.Enums {
			facts, err := planFacts(e)
			if err != nil {
				return err
			}
			if facts == nil {
				continue
			}
			if err := checkInviteLimit(f.Desc, facts); err != nil {
				return err
			}
			g := gen.NewGeneratedFile(path.Dir(f.Desc.Path())+"/plan.codegen.go", f.GoImportPath)
			writeGoPlanAccessors(g, f.GoPackageName, e, facts)
		}
	}
	return nil
}

func writeGoPlanAccessors(g *protogen.GeneratedFile, pkg protogen.GoPackageName, e *protogen.Enum, facts map[*protogen.EnumValue]planFact) {
	g.P(formatHeader("//"))
	g.P()
	g.P("package ", pkg)
	g.P()
	g.P("// Seats is how many members the plan allows, including the owner. Zero means no fixed seat limit.")
	g.P("func (x ", e.GoIdent, ") Seats() int { return x.facts().seats }")
	g.P()
	g.P("// MonthlyMemorisedMessages is how many messages the plan can memorise each month.")
	g.P("func (x ", e.GoIdent, ") MonthlyMemorisedMessages() int64 { return x.facts().monthlyMemorisedMessages }")
	g.P()
	g.P("// SoldInStores reports whether the plan can be purchased through the app stores.")
	g.P("func (x ", e.GoIdent, ") SoldInStores() bool { return x.facts().soldInStores }")
	g.P()
	g.P("type planFacts struct {")
	g.P("seats int")
	g.P("monthlyMemorisedMessages int64")
	g.P("soldInStores bool")
	g.P("}")
	g.P()
	g.P("func (x ", e.GoIdent, ") facts() planFacts {")
	g.P("switch x {")
	for _, v := range e.Values {
		f := facts[v]
		g.P("case ", v.GoIdent, ":")
		g.P("return planFacts{", f.seats, ", ", f.monthlyMemorisedMessages, ", ", f.soldInStores, "}")
	}
	g.P("}")
	g.P("return planFacts{}")
	g.P("}")
}

func writeSwiftPlanAccessors(b *strings.Builder, e *protogen.Enum, facts map[*protogen.EnumValue]planFact) {
	fmt.Fprintf(b, "\nextension %s {\n", e.Desc.Name())
	b.WriteString(`    /// Members the plan allows, including the owner. Zero means no fixed seat limit.
    public var seats: Int { facts.seats }

    /// Messages the plan can memorise each month.
    public var monthlyMemorisedMessages: Int64 { facts.monthlyMemorisedMessages }

    /// Whether the plan can be purchased through the app stores.
    public var soldInStores: Bool { facts.soldInStores }

    private var facts: (seats: Int, monthlyMemorisedMessages: Int64, soldInStores: Bool) {
        switch self {
`)
	for _, v := range listCases(e) {
		f := facts[v]
		name := formatSwiftCase(string(e.Desc.Name()), formatLowerCamel(formatCaseName(e, v)))
		fmt.Fprintf(b, "        case .%s: return (%d, %d, %t)\n", name, f.seats, f.monthlyMemorisedMessages, f.soldInStores)
	}
	b.WriteString("        }\n    }\n}\n")
}
