package store_test

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"telephone.computer/server/store"
)

// User reads a tenant file's name back into its user, and tells a name that does not end as a tenant file's.
func TestUserIsTenantNamesInverse(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, file, user string
	}{
		{"a user's file", store.TenantName(kept), kept},
		{"a side file", store.TenantName(kept) + "-wal", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			user, ok := store.User(tc.file)
			if ok != (tc.user != "") || (ok && user != tc.user) {
				t.Fatalf("User(%q) = %q, %v; want %q", tc.file, user, ok, tc.user)
			}
		})
	}
}

// No tenant file is named by the suffix alone: the name and the path of no user's file are refused, before anything is
// made in the data directory.
func TestATenantFileForNoUserIsRefused(t *testing.T) {
	t.Parallel()
	for name, refuse := range map[string]func(dir string){
		"its name": func(string) { store.TenantName("") },
		"its path": func(dir string) { store.TenantPath(dir, "") },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dir := t.TempDir()
			refused := func() (refused bool) {
				defer func() { refused = recover() != nil }()
				refuse(dir)
				return false
			}()
			if entries, err := os.ReadDir(dir); !refused || err != nil || len(entries) != 0 {
				t.Errorf("a tenant file for no user: refused %v, and the data directory holds %v, %v; want refused and "+
					"empty", refused, entries, err)
			}
		})
	}
}

// Users lists the users whose tenant files are in the data directory, in order.
func TestUsersListsTheTenantFiles(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	tenants := filepath.Join(dir, store.TenantsName)
	if err := os.Mkdir(tenants, 0o700); err != nil {
		t.Fatal(err)
	}
	for _, user := range []string{kept, deleted} {
		if err := os.WriteFile(filepath.Join(tenants, store.TenantName(user)), nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if users, err := store.Users(dir); err != nil || !slices.Equal(users, []string{deleted, kept}) {
		t.Fatalf("Users = %q, %v; want %s and %s", users, err, deleted, kept)
	}
}
