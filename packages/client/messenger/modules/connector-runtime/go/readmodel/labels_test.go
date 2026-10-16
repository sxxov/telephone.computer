package readmodel

import "testing"

func text(value string) *string { return &value }

func TestPersonLabelNamesPeopleTheWayWhatsAppDoes(t *testing.T) {
	phone := text("+1 555-010-0006")
	for name, test := range map[string]struct {
		profile    Profile
		want, note string
	}{
		"saved name":             {Profile{Name: text("Aisha Rahman"), BusinessName: text("Lychee"), PushName: text("Aisha"), Phone: phone}, "Aisha Rahman", ""},
		"business":               {Profile{BusinessName: text("Lychee Studio"), PushName: text("Lee"), Phone: phone}, "Lychee Studio", ""},
		"number and push name":   {Profile{PushName: text(" Ben "), Phone: phone}, "+1 555-010-0006 ~Ben", "~Ben"},
		"number only":            {Profile{Phone: phone, Name: text("  ")}, "+1 555-010-0006", ""},
		"hidden number":          {Profile{PushName: text("Mei")}, "~Mei", ""},
		"nothing known":          {Profile{}, "lid-…0001", ""},
		"blank names, no number": {Profile{Name: text(""), PushName: text(" ")}, "lid-…0001", ""},
	} {
		if got := PersonLabel("lid-201000000001", test.profile); got.Text != test.want || got.Note != test.note {
			t.Errorf("%s: label = %+v, want %q (note %q)", name, got, test.want, test.note)
		}
	}
	for id, want := range map[string]string{"short-id": "short-id", "123456789012": "123456789012",
		"名字名字名字名字名字名字名字": "名字名字…名字名字"} {
		if got := PersonLabel(id, Profile{}).Text; got != want {
			t.Errorf("short id of %q = %q, want %q", id, got, want)
		}
	}
}

// The worker hears the saved name, else the business name, else the push
// name, else the number: never a placeholder and never "~".
func TestPrimaryNameIsSavedThenBusinessThenPushThenPhone(t *testing.T) {
	for want, profile := range map[string]Profile{
		"Aisha Rahman":    {Name: text("Aisha Rahman"), BusinessName: text("Lychee"), PushName: text("Aisha"), Phone: text("+60 12-345 6789")},
		"Ben's Bikes":     {BusinessName: text(" Ben's Bikes "), PushName: text("Ben"), Phone: text("+1 555-010-0006")},
		"Lychee Studio":   {BusinessName: text("Lychee Studio"), Phone: text("+60 12-345 6789")},
		"Ben":             {BusinessName: text("  "), PushName: text("Ben"), Phone: text("+1 555-010-0006")},
		"+1 555-010-0006": {Phone: text("+1 555-010-0006")},
		"":                {Name: text(" ")},
	} {
		if got := profile.PrimaryName(); got != want {
			t.Errorf("primary name of %+v = %q, want %q", profile, got, want)
		}
	}
}

func TestLabelMainDropsTheLighterNote(t *testing.T) {
	for _, test := range []struct {
		label Label
		want  string
	}{
		{Label{Text: "+1 555-010-0006 ~Ben", Note: "~Ben"}, "+1 555-010-0006"},
		{Label{Text: "Aisha Rahman"}, "Aisha Rahman"},
		{Label{Text: "~Mei"}, "~Mei"},
	} {
		if got := test.label.Main(); got != test.want {
			t.Errorf("Main of %+v = %q, want %q", test.label, got, test.want)
		}
	}
}
