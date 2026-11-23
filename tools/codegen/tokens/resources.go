package tokens

import (
	"fmt"
	"math"
	"strings"

	"telephone.computer/tools/codegen/lang"
)

// resources writes tokens.xml: each colour Android's XML takes as a resource, such as the launcher icon's, in each
// appearance its token names, <name>_light or <name>_dark. Only those, as a colour resource nothing reads is dead code
// Lint refuses, and a palette of them would invite colorResource where the theme's colours belong. There is no
// values-night, as a resource that followed the appearance would hide which one it draws.
func resources(name string, families []family) string {
	var b strings.Builder
	fmt.Fprintf(&b, "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<!-- %s -->\n<resources>\n", header(name))
	for _, f := range families {
		for _, t := range f.tokens {
			for _, r := range t.resources() {
				fmt.Fprintf(&b, "    <color name=\"%s\">%s</color>\n", r.name, r.value)
			}
		}
	}
	b.WriteString("</resources>\n")
	return b.String()
}

type resourceColour struct{ name, value string }

// resources are a token's colour resources on Android, light then dark, each where its token names that appearance.
func (t token) resources() []resourceColour {
	c, ok := t.value[android].(colourValue)
	if !ok {
		return nil
	}
	var all []resourceColour
	for i, look := range shapeAppearances {
		if c.resource[i] {
			all = append(all, resourceColour{lang.Snake(t.name) + "_" + look, argb([2]rgbaValue{c.light, c.dark}[i])})
		}
	}
	return all
}

// argb is a colour as Android's resources write it, #AARRGGBB.
func argb(c rgbaValue) string {
	return fmt.Sprintf("#%02X%02X%02X%02X", uint8(math.Round(c.a*255)), c.r, c.g, c.b)
}
