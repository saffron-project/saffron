//go:build linux && !cgo

package platform

import "saffron/internal/apperr"

func (s *Service) WriteClipboard(c Clipboard) error {
	return apperr.New(apperr.Unsupported, "GTK4 clipboard requires cgo")
}
