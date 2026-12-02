// Package fixture stands for tools/internal/fixture, which implements fixture.FindOutside and RepositoryRoot by
// climbing.
package fixture

import (
	"os"
	"testing"
)

func TestClimbs(t *testing.T) {
	_, _ = os.ReadFile("../../../go.work")
}
