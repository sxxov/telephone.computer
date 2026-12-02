package scope

import "gopkg.in/yaml.v3"

// A Package is a package of ours that a rule's settings name by its folder (server/api), as its import path
// (telephone.computer/server/api). It fails to decode when the folder is not in the tree.
type Package string

// UnmarshalYAML decodes node, a folder from the repository's root, as its package's import path.
func (p *Package) UnmarshalYAML(node *yaml.Node) error {
	if err := checkSettingsFolder(node.Value, node.Value); err != nil {
		return err
	}
	*p = Package(Root + "/" + node.Value)
	return nil
}
