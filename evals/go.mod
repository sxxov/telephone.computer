module telephone.computer/evals

go 1.27.0

replace telephone.computer/server => ../server

replace telephone.computer/shared => ../shared

require (
	telephone.computer/server v0.0.0-00010101000000-000000000000
	telephone.computer/shared v0.0.0-00010101000000-000000000000
)
