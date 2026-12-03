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

func main() {
	frontend, err := fs.Sub(assets, "frontend/dist")
	if err != nil {
		log.Fatal(err)
	}
	if err = app.Run(frontend, plugins.Builtin); err != nil {
		log.Fatal(err)
	}
}
