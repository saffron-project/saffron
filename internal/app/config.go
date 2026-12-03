package app

import (
	"os"
	"path/filepath"
)

func configDir() (string, error) {
	if override := os.Getenv("SAFFRON_CONFIG_DIR"); override != "" {
		return filepath.Abs(override)
	}
	root, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(root, "Saffron"), nil
}
