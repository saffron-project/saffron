package main

import (
	"embed"
	"io/fs"
	"log"

	"saffron/internal/app"
	"saffron/plugins"
)

//go:embed all:frontend/dist
var assets embed.FS

// version is injected at build time with -ldflags "-X main.version=x.y.z".
var version = "0.0.0-dev"

func main() {
	frontend, err := fs.Sub(assets, "frontend/dist")
	if err != nil {
		log.Fatal(err)
	}
	if err = app.Run(frontend, plugins.Builtin, version); err != nil {
		log.Fatal(err)
	}
}
