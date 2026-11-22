package parts

func rootOf(any) {}

type rootBox struct{ value string }

func (rootBox) method() {}

var globalBox rootBox

func Roots(local rootBox) {
	rootOf(&local.value)    // want `root is local`
	rootOf(globalBox.value) // want `root is globalBox`
	rootOf(local.method)    // want `no variable root` `method is taken as a value`
}
