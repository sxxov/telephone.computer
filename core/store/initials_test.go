package store

import "testing"

func TestInitialsAreTheFirstLetterOfEachOfANamesFirstTwoWordsThatHaveOne(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ name, want string }{
		"two words":                           {name: "Aisyah Rahman", want: "AR"},
		"one word":                            {name: "Daniel", want: "D"},
		"more words give the first two":       {name: "Nur Aisyah binti Rahman", want: "NA"},
		"lower case is upper-cased":           {name: "wei jie", want: "WJ"},
		"a word's first letter":               {name: "(Mum) 7-Eleven", want: "ME"},
		"a word with no letter is skipped":    {name: "Dr. 2 Who", want: "DW"},
		"emoji are never initials":            {name: "👩🏽‍💻 Siti 🇲🇾 Nur", want: "SN"},
		"a letter after an emoji":             {name: "🌸Aisyah", want: "A"},
		"emoji alone give none":               {name: "👨‍👩‍👧‍👦 ❤️", want: ""},
		"a phone number gives none":           {name: "+60 12-345 6789", want: ""},
		"empty gives none":                    {name: "", want: ""},
		"spaces alone give none":              {name: " \t ", want: ""},
		"a letter keeps its marks":            {name: "Émile Zola", want: "ÉZ"},
		"a modifier letter is no initial":     {name: "ʻIolani Kahale", want: "IK"},
		"Chinese, without case or spaces":     {name: "王小明", want: "王"},
		"Japanese, with an ideographic space": {name: "山田　太郎", want: "山太"},
		"Korean":                              {name: "김민수", want: "김"},
		"Arabic, right to left":               {name: "محمد علي", want: "مع"},
		"Hindi, a conjunct whole":             {name: "प्रकाश कुमार", want: "प्रकु"},
		"Thai, a consonant with its vowel":    {name: "ทิพย์ สุข", want: "ทิสุ"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := deriveInitials(tc.name); got != tc.want {
				t.Errorf("initials(%q) = %q; want %q", tc.name, got, tc.want)
			}
		})
	}
}
