package middle

import "inner"

func Measure(s inner.Sizer) int { return s.Size() }
