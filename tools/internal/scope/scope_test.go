package scope_test

import (
	"go/types"
	"slices"
	"testing"

	"telephone.computer/tools/internal/scope"
)

func TestElements(t *testing.T) {
	t.Parallel()
	pkg := types.NewPackage("telephone.computer/x", "x")
	named := func(name string, underlying types.Type) *types.Named {
		return types.NewNamed(types.NewTypeName(0, pkg, name, nil), underlying, nil)
	}
	chat, key := named("Chat", types.NewStruct(nil, nil)), named("Key", types.Typ[types.String])
	chats := named("Chats", types.NewSlice(chat))
	str := types.NewStruct(nil, nil)
	alias := types.NewAlias(types.NewTypeName(0, pkg, "Ptr", nil), types.NewPointer(chat))
	for _, tc := range []struct {
		name string
		t    types.Type
		want []types.Type
	}{
		{"a named type", chat, []types.Type{chat}},
		{"pointers and slices", types.NewSlice(types.NewPointer(types.NewSlice(chat))), []types.Type{chat}},
		{"an array and a channel", types.NewArray(types.NewChan(types.SendRecv, chat), 2), []types.Type{chat}},
		{"a map's key, then its value", types.NewMap(key, types.NewPointer(chat)), []types.Type{key, chat}},
		{"an alias", types.NewSlice(alias), []types.Type{chat}},
		{"a named slice, not looked through", types.NewPointer(chats), []types.Type{chats}},
		{"a struct", types.NewPointer(str), []types.Type{str}},
		{"a basic type", types.Typ[types.Int], []types.Type{types.Typ[types.Int]}},
		{"nil", nil, nil},
	} {
		if got := scope.Elements(tc.t); !slices.Equal(got, tc.want) {
			t.Errorf("%s: Elements(%v) = %v; want %v", tc.name, tc.t, got, tc.want)
		}
	}
}
