package app

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLogRotationPreservesThreeBackups(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs", "saffron.log")
	w := &rotatingLog{path: path, limit: 4}
	for _, line := range []string{"1111", "2222", "3333", "4444", "5555"} {
		if _, err := w.Write([]byte(line)); err != nil {
			t.Fatal(err)
		}
	}
	for suffix, want := range map[string]string{"": "5555", ".1": "4444", ".2": "3333", ".3": "2222"} {
		b, err := os.ReadFile(path + suffix)
		if err != nil || string(b) != want {
			t.Fatalf("%s: %q %v", suffix, b, err)
		}
	}
}
