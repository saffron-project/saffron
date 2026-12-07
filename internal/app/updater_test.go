package app

import "testing"

func TestUpdateSupportFor(t *testing.T) {
	tests := []struct {
		name     string
		goos     string
		version  string
		key      string
		appimage string
		want     bool
		reason   string
	}{
		{"development build", "darwin", "dev", "key", "", false, "development"},
		{"missing version", "windows", "", "key", "", false, "development"},
		{"unsigned release build", "darwin", "1.2.3", "", "", false, "unsigned-build"},
		{"linux package", "linux", "1.2.3", "key", "", false, "linux-package"},
		{"linux appimage", "linux", "1.2.3", "key", "/tmp/Saffron.AppImage", true, ""},
		{"windows", "windows", "1.2.3", "key", "", true, ""},
		{"key whitespace", "windows", "1.2.3", " key\n", "", true, ""},
		{"macos", "darwin", "1.2.3", "key", "", true, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, reason := updateSupportFor(tt.goos, tt.version, tt.key, tt.appimage)
			if got != tt.want || reason != tt.reason {
				t.Fatalf("updateSupportFor() = %v, %q; want %v, %q", got, reason, tt.want, tt.reason)
			}
		})
	}
}

func TestUnsupportedUpdateStatus(t *testing.T) {
	c := &updateController{supported: false, reason: "linux-package", current: "1.2.3"}
	status := c.status()
	if status.Supported || status.State != "unsupported" || status.Reason != "linux-package" || status.CurrentVersion != "1.2.3" {
		t.Fatalf("unexpected status: %+v", status)
	}
	if err := c.require(); err == nil {
		t.Fatal("unsupported installation must reject update operations")
	}
}
