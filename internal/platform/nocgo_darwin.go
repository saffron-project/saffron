//go:build darwin && !cgo

package platform

import "saffron/internal/apperr"

func unavailable() error                          { return apperr.New(apperr.Unsupported, "native macOS support requires cgo") }
func (s *Service) Trash(string) error             { return unavailable() }
func (s *Service) Reveal(string) error            { return unavailable() }
func (s *Service) WriteClipboard(Clipboard) error { return unavailable() }
func openURL(string) error                        { return unavailable() }
