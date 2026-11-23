package exempt

import "testing"

func TestServer(t *testing.T) {}

func TestMain(m *testing.M) {}

func Test(t *testing.T) {}

func Test_port(t *testing.T) {}

func BenchmarkServer(b *testing.B) {}

func FuzzServer(f *testing.F) {}

func ExampleServer() {}

func Example_port() {}

func Testify() {} // want `Testify does not begin with a verb`

func (s *Server) TestPort() {} // want `TestPort does not begin with a verb`

func harness() *Server { return New() } // want `harness does not begin with a verb`
