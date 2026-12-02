package scope

import "gopkg.in/yaml.v3"

// A Function is a function of ours that a rule's settings name by its package's folder and its name, as go/types
// writes its full name: server/api.Mount as telephone.computer/server/api.Mount. It fails to decode when its package's
// folder is not in the tree.
type Function string

// UnmarshalYAML decodes node, a function by its package's folder, as go/types writes its full name.
func (f *Function) UnmarshalYAML(node *yaml.Node) error {
	if err := checkSettingsFolder(node.Value, findPlacePackage(node.Value)); err != nil {
		return err
	}
	*f = Function(resolvePlaceFunction(node.Value))
	return nil
}
