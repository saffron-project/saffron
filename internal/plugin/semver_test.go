package plugin

import "testing"

func TestSemverStrictParsing(t *testing.T) {
	valid := []string{"1.0.0", "1.0.0-alpha", "1.0.0-alpha.1", "1.0.0+build.1", "0.0.0-dev"}
	for _, v := range valid {
		if !semver.MatchString(v) {
			t.Fatalf("%s should be valid semver", v)
		}
	}
	invalid := []string{"1.0", "01.0.0", "1.0.0-", "1.0.0-01", "1.0.0-alpha..x", "1.0.0+build..x"}
	for _, v := range invalid {
		if semver.MatchString(v) {
			t.Fatalf("%s should not be valid semver", v)
		}
	}
}

func TestDevExceptionAppliesOnlyToAppVersion(t *testing.T) {
	if CompareVersions("1.0.0-dev", "1.0.0") >= 0 {
		t.Fatal("a plugin prerelease must use normal semver precedence")
	}
	if CompareVersions("1.0.0", "1.0.0-dev") <= 0 {
		t.Fatal("release should sort after prerelease")
	}
	if compareAppVersion("0.0.0-dev", "99.0.0") <= 0 {
		t.Fatal("development app builds should satisfy minAppVersion")
	}
	if compareAppVersion("1.0.0-dev+local", "99.0.0") <= 0 {
		t.Fatal("development suffix should still apply before build metadata")
	}
}
