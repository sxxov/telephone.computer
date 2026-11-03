// Package command is the one package that may import os/exec.
package command

import "os/exec"

func Run() { _ = exec.Command("true") }
