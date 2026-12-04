package platform

import (
	"go/build"
	"slices"
	"testing"
)

func inspectorBuildFile(t *testing.T, goos string, cgo bool, tags ...string) string {
	t.Helper()
	ctx := build.Default
	ctx.GOOS = goos
	ctx.GOARCH = "arm64"
	ctx.CgoEnabled = cgo
	ctx.BuildTags = tags
	pkg, err := ctx.ImportDir(".", 0)
	if err != nil {
		t.Fatal(err)
	}
	files := append(append([]string{}, pkg.GoFiles...), pkg.CgoFiles...)
	native := slices.Contains(files, "inspector_darwin.go")
	fallback := slices.Contains(files, "inspector_other.go")
	if native == fallback {
		t.Fatalf("inspector selection for %s cgo=%v tags=%v: native=%v fallback=%v", goos, cgo, tags, native, fallback)
	}
	if native {
		return "native"
	}
	return "fallback"
}

func TestInspectorBuildSelection(t *testing.T) {
	tests := []struct {
		name string
		goos string
		cgo  bool
		tags []string
		want string
	}{
		{"darwin development private", "darwin", true, []string{"private_mac_apis"}, "native"},
		{"darwin production private", "darwin", true, []string{"private_mac_apis", "production"}, "fallback"},
		{"darwin production devtools private", "darwin", true, []string{"private_mac_apis", "production", "devtools"}, "native"},
		{"darwin without private tag", "darwin", true, nil, "fallback"},
		{"darwin server", "darwin", true, []string{"private_mac_apis", "server"}, "fallback"},
		{"darwin purego", "darwin", true, []string{"private_mac_apis", "purego"}, "fallback"},
		{"darwin without cgo", "darwin", false, []string{"private_mac_apis"}, "fallback"},
		{"ios", "ios", true, []string{"private_mac_apis"}, "fallback"},
		{"linux", "linux", true, []string{"private_mac_apis"}, "fallback"},
		{"windows", "windows", true, []string{"private_mac_apis"}, "fallback"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := inspectorBuildFile(t, test.goos, test.cgo, test.tags...); got != test.want {
				t.Fatalf("got %s, want %s", got, test.want)
			}
		})
	}
}
