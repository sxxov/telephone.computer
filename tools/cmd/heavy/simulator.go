package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"

	"telephone.computer/tools/internal/command"
)

func selectSimulator(ctx context.Context, run command.Runner, model, slotPath string) (string, error) {
	slot := strings.TrimSuffix(strings.TrimPrefix(filepath.Base(slotPath), "slot-"), ".lock")
	name := model + " slot " + slot
	var output bytes.Buffer
	spec := command.Spec{Stdout: &output}
	if err := run(ctx, spec, "xcrun", "simctl", "list", "devices", "available", "--json"); err != nil {
		return "", err
	}
	var listed struct {
		Devices map[string][]struct {
			Name string `json:"name"`
			ID   string `json:"udid"`
		} `json:"devices"`
	}
	if err := json.Unmarshal(output.Bytes(), &listed); err != nil {
		return "", fmt.Errorf("reading available Simulators: %w", err)
	}
	var id string
	for _, devices := range listed.Devices {
		for _, device := range devices {
			if device.Name != name {
				continue
			}
			if id != "" {
				return "", fmt.Errorf("more than one available Simulator is named %q", name)
			}
			id = device.ID
		}
	}
	if id != "" {
		return id, nil
	}
	// The test device needs the model and runtime, without copying the shared device's state.
	output.Reset()
	if err := run(ctx, spec, "xcrun", "simctl", "create", name, model); err != nil {
		return "", err
	}
	id = strings.TrimSpace(output.String())
	if id == "" {
		return "", fmt.Errorf("creating Simulator %q returned no device ID", name)
	}
	return id, nil
}
