package main

import (
	"math/rand/v2"
	"strings"
)

// texts writes synthetic message texts of mixed lengths from a fixed vocabulary, so rows differ in height as a real
// chat's do: mostly a line, some a paragraph, a few a page, now and then emoji alone or a long link that has to wrap.
type texts struct {
	random *rand.Rand
}

var (
	words = strings.Fields(`ok yes no maybe sure thanks see you soon tomorrow tonight later today running late on my
		way almost there where are we meeting what time works for everyone the train is delayed again can you send
		the file I will call after lunch did you see the photos from last weekend that sounds great let me check
		honestly no idea sorry just saw this happy birthday congrats that is amazing news`)
	emoji = []string{"😂", "👍", "❤️", "🙏", "🎉", "😅", "🔥", "👀"}
	link  = "https://example.com/shared/albums/2025-summer-trip/day-3/photos?view=grid&sort=newest"
)

// lengths are the classes of a text's length in words, each with its share in a hundred.
var lengths = []struct{ share, least, most int }{
	{share: 55, least: 1, most: 8},
	{share: 30, least: 9, most: 30},
	{share: 12, least: 31, most: 90},
	{share: 3, least: 91, most: 250},
}

// pickMessage picks a new message's text.
func (t texts) pickMessage() string {
	switch n := t.random.IntN(100); {
	case n < 5:
		return t.pickEmoji()
	case n < 7:
		return t.pickWords(3) + " " + link
	}
	return t.pickOfClass(t.pickClass())
}

// pickOther picks a text of another length class than old's, as an edit that changes the row's height.
func (t texts) pickOther(old string) string {
	was := t.findClass(old)
	class := t.pickClass()
	for class == was {
		class = t.pickClass()
	}
	return t.pickOfClass(class)
}

func (t texts) pickClass() int {
	n := t.random.IntN(100)
	for i, length := range lengths {
		if n -= length.share; n < 0 {
			return i
		}
	}
	return len(lengths) - 1
}

func (t texts) findClass(text string) int {
	n := len(strings.Fields(text))
	for i, length := range lengths {
		if n <= length.most {
			return i
		}
	}
	return len(lengths) - 1
}

// pickOfClass picks a text of a length the class allows; a page-long one breaks into paragraphs.
func (t texts) pickOfClass(class int) string {
	length := lengths[class]
	n := length.least + t.random.IntN(length.most-length.least+1)
	if n <= 90 {
		return t.pickWords(n)
	}
	var paragraphs []string
	for n > 0 {
		take := min(n, 30+t.random.IntN(40))
		paragraphs = append(paragraphs, t.pickWords(take))
		n -= take
	}
	return strings.Join(paragraphs, "\n\n")
}

func (t texts) pickWords(n int) string {
	out := make([]string, n)
	for i := range out {
		out[i] = words[t.random.IntN(len(words))]
	}
	out[0] = strings.ToUpper(out[0][:1]) + out[0][1:]
	return strings.Join(out, " ")
}

func (t texts) pickEmoji() string {
	out := make([]string, 1+t.random.IntN(3))
	for i := range out {
		out[i] = emoji[t.random.IntN(len(emoji))]
	}
	return strings.Join(out, "")
}
