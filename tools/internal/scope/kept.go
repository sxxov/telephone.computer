package scope

// A Kept name is one the owner keeps in the file at Path, though a rule would report it, for the reason Why.
type Kept struct {
	Name string `yaml:"name"`
	Path string `yaml:"path"`
	Why  string `yaml:"why"`
}
