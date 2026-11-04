package store_test

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"telephone.computer/server/store"
)

// User reads a tenant file's name back into its user, and refuses any name TenantName could not have made from a user
// with no separator: the name of a file in the data directory, or of a key in the bucket.
func TestUserIsTenantNamesInverse(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, file, user string
	}{
		{"a user's file", store.TenantName(kept), kept},
		{"an empty user", store.TenantName(""), ""},
		{"a path below", "a/b.db", ""},
		{"a path above", "../../outside.db", ""},
		{"another file", "volume-marker", ""},
		{"a side file", store.TenantName(kept) + "-wal", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			user, ok := store.User(tc.file)
			if user != tc.user || ok != (tc.user != "") {
				t.Fatalf("User(%q) = %q, %v; want %q", tc.file, user, ok, tc.user)
			}
		})
	}
}

// Users lists the users whose tenant files are in the data directory, and no file that names none.
func TestUsersListsOnlyTenantFiles(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	tenants := filepath.Join(dir, store.TenantsName)
	if err := os.Mkdir(tenants, 0o700); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{store.TenantName(kept), store.TenantName(""), "volume-marker"} {
		if err := os.WriteFile(filepath.Join(tenants, name), nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if users, err := store.Users(dir); err != nil || !slices.Equal(users, []string{kept}) {
		t.Fatalf("Users = %q, %v; want %s alone", users, err, kept)
	}
}
