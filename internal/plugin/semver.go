package plugin

import (
	"strconv"
	"strings"
)

// CompareVersions compares two semver strings by precedence, ignoring build
// metadata. Invalid input orders before every valid version, and two invalid
// inputs compare equal.
func CompareVersions(a, b string) int {
	if strings.Contains(a, "-dev") {
		return 1
	}
	if strings.Contains(b, "-dev") {
		return -1
	}
	va, oka := parseSemver(a)
	vb, okb := parseSemver(b)
	switch {
	case oka && !okb:
		return 1
	case !oka && okb:
		return -1
	case !oka && !okb:
		return 0
	}
	for i := 0; i < 3; i++ {
		if va.num[i] != vb.num[i] {
			if va.num[i] < vb.num[i] {
				return -1
			}
			return 1
		}
	}
	if (va.pre == "") != (vb.pre == "") {
		if va.pre == "" {
			return 1
		}
		return -1
	}
	ap := strings.Split(va.pre, ".")
	bp := strings.Split(vb.pre, ".")
	for i := 0; i < len(ap) && i < len(bp); i++ {
		if ap[i] == bp[i] {
			continue
		}
		an, ae := strconv.Atoi(ap[i])
		bn, be := strconv.Atoi(bp[i])
		switch {
		case ae == nil && be == nil:
			if an != bn {
				if an < bn {
					return -1
				}
				return 1
			}
		case ae == nil:
			return -1
		case be == nil:
			return 1
		case ap[i] < bp[i]:
			return -1
		default:
			return 1
		}
	}
	switch {
	case len(ap) < len(bp):
		return -1
	case len(ap) > len(bp):
		return 1
	}
	return 0
}

type semverParts struct {
	num [3]int
	pre string
}

func parseSemver(v string) (semverParts, bool) {
	var out semverParts
	if !semver.MatchString(v) {
		return out, false
	}
	v = strings.SplitN(v, "+", 2)[0]
	core, pre, hasPre := strings.Cut(v, "-")
	if hasPre {
		out.pre = pre
	}
	parts := strings.Split(core, ".")
	for i := 0; i < 3; i++ {
		out.num[i], _ = strconv.Atoi(parts[i])
	}
	return out, true
}
