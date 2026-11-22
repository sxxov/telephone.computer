package flow

import "strconv"

func valueLeaves(any) {}

func ValueLeaves(text string, n int) {
	valueLeaves([]byte(strconv.Quote(text)))                             // want `value leaf strconv.Quote\(text\)$`
	valueLeaves((strconv.Itoa(n)))                                       // want `value leaf strconv.Itoa\(n\)$`
	valueLeaves([]any{strconv.Quote(text), strconv.Itoa(n)})             // want `value leaf strconv.Quote\(text\)$` `value leaf strconv.Itoa\(n\)$`
	valueLeaves(map[string]string{strconv.Quote(text): strconv.Itoa(n)}) // want `value leaf strconv.Quote\(text\)$` `value leaf strconv.Itoa\(n\)$`
	valueLeaves(struct{ s string }{s: strconv.Quote(text)})              // want `value leaf strconv.Quote\(text\)$`
	valueLeaves([2]string{1: strconv.Quote(text)})                       // want `value leaf strconv.Quote\(text\)$`
	valueLeaves(strconv.Quote(text) + strconv.Itoa(n))                   // want `value leaf strconv.Quote\(text\)$` `value leaf strconv.Itoa\(n\)$`
	valueLeaves(strconv.Quote(text)[:n])                                 // want `value leaf strconv.Quote\(text\)$`
	valueLeaves(strconv.Quote(text)[n])                                  // want `value leaf strconv.Quote\(text\)$`
	valueLeaves(carriedValue(strconv.Quote(text)))                       // want `value leaf strconv.Quote\(text\)$`

	number, err := strconv.Atoi(text) // want `value leaf strconv.Atoi\(text\)$`
	valueLeaves([]any{number, err})
}

func carriedValue(s string) string {
	t := s
	return t
}
