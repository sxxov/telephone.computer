module telephone.computer/core

go 1.27.0

require (
	example.com/evil v0.0.0
	example.com/evil2 v0.0.0
)

replace (
	example.com/evil => ./testdata/evil
	example.com/evil2 => ../docs/evil2
)
