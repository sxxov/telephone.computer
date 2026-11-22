package parts

func writtenInputs(any) {}

func readOnlyIDs(ids []string) {
	seen := map[string]bool{}
	for _, id := range ids {
		seen[id] = true
	}
}

func replaceID(ids []string) { ids[0] = "changed" }

func WritesHandedBack() {
	ids := []string{"first"}
	readOnlyIDs(ids)
	writtenInputs(ids)

	changed := []string{"first"}
	replaceID(changed)
	writtenInputs(changed) // want `changed is written to`
}
