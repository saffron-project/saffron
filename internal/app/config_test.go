package app

import "testing"

func TestConfigOverride(t *testing.T) {
	root := t.TempDir()
	t.Setenv("SAFFRON_CONFIG_DIR", root)
	got, err := configDir()
	if err != nil || got != root {
		t.Fatalf("got %q, %v", got, err)
	}
}
