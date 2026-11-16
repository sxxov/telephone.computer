module example.test/main

go 1.27.0

replace (
	example.test/dep => ../dep
	example.test/fixture => ../../..
	example.test/repository => ../../../../../..
	example.test/pinned => example.test/fork v1.0.0
)
