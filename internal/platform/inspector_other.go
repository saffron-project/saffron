//go:build !darwin || ios || server || purego || !cgo || !private_mac_apis || (production && !devtools)

package platform

import "unsafe"

func (s *Service) OpenWebInspector(window unsafe.Pointer) {}
