// Package plugins embeds built-in manifests, compiled code, themes and fonts.
// Build the pnpm workspace before compiling Go.
package plugins

import "embed"

//go:embed */saffron-plugin.json all:*/dist all:_shared
var Builtin embed.FS
