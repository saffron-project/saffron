package app

import "testing"

func TestDevtoolsRequested(t *testing.T) {
	if !devtoolsRequested([]string{"--devtools"}) {
		t.Fatal("devtools flag not detected")
	}
	if devtoolsRequested([]string{"--devtools=false"}) || devtoolsRequested(nil) {
		t.Fatal("unexpected devtools activation")
	}
}
