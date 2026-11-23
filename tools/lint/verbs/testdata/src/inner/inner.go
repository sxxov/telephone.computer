package inner

// Sizer is declared two imports away from the package whose type implements it.
type Sizer interface{ Size() int }
