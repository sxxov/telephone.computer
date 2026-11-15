// Package kinds declares types that hold a Target in each way a type can, and types that hold none.
package kinds

import "other"

type Target struct{} // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`

type Alias = Target // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`

// Elements: a pointer's, a slice's, an array's, a channel's, a map's key and value.
type (
	Pointer *Target           // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`
	Slice   []Target          // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`
	Array   [2]*Target        // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`
	Chan    chan Target       // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`
	Value   map[string]Target // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`
	Key     map[Target]int    // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`
	Plain   struct{ n int }
)

// Fields: an unexported one only by every field; an exported one, and an embedded one, by both.
type (
	Hidden   struct{ t Target }  // want `every holds Target` `returning holds Target` `own holds Target`
	Shown    struct{ T Target }  // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`
	inner    struct{ T Target }  // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`
	Embedded struct{ inner }     // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`
	Deep     struct{ S []Shown } // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`
)

// Constraint embeds a Target in an interface.
type Constraint interface{ Target } // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`

// A holds a Target after a field of a type, B, that holds one only through A: B is asked about after A was.
type (
	A struct { // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`
		B *B
		T Target
	}
	B struct{ A *A } // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`
)

// Named types of another package: one that is a Target is found by every rule; the own rule does not look into one
// that holds a Target (Holder), even through the package's own types (Wrapped), and still looks into its own (Mine).
type (
	Theirs  struct{ T other.Target } // want `every holds other.Target` `returning holds other.Target` `own holds other.Target` `reflected holds other.Target`
	Foreign struct{ H other.Holder } // want `every holds other.Target` `returning holds other.Target` `reflected holds other.Target`
	Wrapped struct{ W []Foreign }    // want `every holds other.Target` `returning holds other.Target` `reflected holds other.Target`
	Mine    struct{ S *Shown }       // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`
)

// Loop refers only to itself.
type Loop struct{ Next *Loop }

// Results: a tuple holds what one of its parts holds.
func pair() (int, *Target) { return 0, nil } // want `every holds Target` `returning holds Target` `own holds Target` `reflected holds Target`

func none() (int, string) { return 0, "" }

// Functions: only returning looks into one, and only into its results: as a named type, an element, a result, and a
// type that returns only itself, which holds nothing.
type (
	Dial   func() (*Target, error) // want `returning holds Target`
	Dials  []func() Target         // want `returning holds Target`
	Taking func(Target)
	Again  func() Again
)

func dialer() func() Target { return nil } // want `returning holds Target`
