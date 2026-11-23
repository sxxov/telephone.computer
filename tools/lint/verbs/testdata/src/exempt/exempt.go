package exempt

import (
	"fmt"

	"middle"
)

type Server struct {
	port   int
	config struct{ host string }
}

type server struct{}

func New() *Server { return &Server{} }

func NewServer() (*Server, error) { return &Server{}, nil }

func newServer() server { return server{} }

func NewClient() *Server { return &Server{} } // want `NewClient does not begin with a verb`

func NewPort() int { return 0 } // want `NewPort does not begin with a verb`

func (s *Server) Port() int { return s.port }

func (s Server) Host() string { return s.config.host }

func (s *Server) Address() string { return s.config.host + ":" } // want `Address does not begin with a verb`

func (s *Server) Peer(i int) int { return s.port + i } // want `Peer does not begin with a verb`

func (s *Server) Twin() *Server { return s } // want `Twin does not begin with a verb`

// Error is the universe's error.
func (*Server) Error() string { return "" }

// String is fmt's Stringer, which the package imports.
func (s Server) String() string { return fmt.Sprint(s.port) }

// Size is inner's Sizer, which the package reaches only through middle, whose imports are not searched.
func (s *Server) Size() int { return middle.Measure(nil) } // want `Size does not begin with a verb`

// Width is no method of an interface Server implements.
func (s *Server) Width() int { return s.port * 2 } // want `Width does not begin with a verb`

type stage interface{ cue() int } // want `cue does not begin with a verb`

// cue is the package's own stage; stage itself is judged where it declares cue.
func (s *Server) cue() int { return s.port + 1 }

type Box[T any] struct{ value T }

var _ stage = (*Server)(nil)

// A generic type's methods are not judged against interfaces, which types.Implements cannot judge for it.
func (b Box[T]) cue() int { return 0 } // want `cue does not begin with a verb`

// fmt calls String on any value, a generic one too.
func (b Box[T]) String() string { return fmt.Sprint(b.value) }

// hook spells out an interface a dependency keeps unexported, as an alias of a literal, and is judged where it
// declares pulse; Server's pulse, which it names, is not.
type hook = interface{ pulse() int } // want `pulse does not begin with a verb`

func (s *Server) pulse() int { return s.port }

var _ hook = (*Server)(nil)
