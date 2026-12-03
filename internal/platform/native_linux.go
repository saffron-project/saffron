package platform

import (
	"net/url"
	"os/exec"
	"saffron/internal/apperr"
)

func command(name string, args ...string) error {
	if _, e := exec.LookPath(name); e != nil {
		return apperr.Wrap(apperr.Unsupported, "desktop facility unavailable", e)
	}
	if e := exec.Command(name, args...).Run(); e != nil {
		return apperr.Wrap(apperr.Unsupported, "desktop operation failed", e)
	}
	return nil
}
func (s *Service) Trash(p string) error {
	if e := command("gio", "trash", p); e == nil {
		return nil
	}
	return trashFallback(p)
}
func (s *Service) Reveal(p string) error {
	u := (&url.URL{Scheme: "file", Path: p}).String()
	return command("gdbus", "call", "--session", "--dest", "org.freedesktop.FileManager1", "--object-path", "/org/freedesktop/FileManager1", "--method", "org.freedesktop.FileManager1.ShowItems", "['"+u+"']", "")
}
func openURL(u string) error { return command("xdg-open", u) }
