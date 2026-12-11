package plugin

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
)

var pluginID = regexp.MustCompile(`^[a-z0-9]+(\.[a-z0-9-]+)+$`)
var localID = regexp.MustCompile(`^[a-z0-9-]+$`)
var semver = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-((0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)(\.(0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*))*))?(\+([0-9a-zA-Z-]+(\.[0-9a-zA-Z-]+)*))?$`)

type manifest struct {
	ID            string                     `json:"id"`
	Name          string                     `json:"name"`
	Version       string                     `json:"version"`
	API           int                        `json:"apiVersion"`
	Type          string                     `json:"type"`
	Main          string                     `json:"main"`
	MinAppVersion string                     `json:"minAppVersion"`
	Author        string                     `json:"author"`
	Description   string                     `json:"description"`
	Repository    string                     `json:"repository"`
	Contributes   map[string]json.RawMessage `json:"contributes"`
}

// ValidateManifest validates raw as a complete plugin manifest. It is a pure
// contract check shared with the market's download boundary; installation
// still repeats it inside the plugin module before any file is trusted.
func ValidateManifest(raw []byte) error {
	_, e := validate(raw)
	return e
}

func resourcePath(p string) bool {
	if p == "" || strings.HasPrefix(p, "/") || strings.ContainsAny(p, "\\:\x00%") {
		return false
	}
	for _, v := range strings.Split(p, "/") {
		if v == "." || v == ".." || v == "" {
			return false
		}
	}
	return true
}
func requiredString(m map[string]any, k string) bool { v, ok := m[k].(string); return ok && v != "" }
func validate(raw []byte) (manifest, error) {
	var m manifest
	if e := json.Unmarshal(raw, &m); e != nil {
		return m, e
	}
	bad := func(s string) (manifest, error) { return m, fmt.Errorf("invalid manifest: %s", s) }
	if !pluginID.MatchString(m.ID) || m.Name == "" || !semver.MatchString(m.Version) || m.API != 1 {
		return bad("identity, version or API")
	}
	if m.MinAppVersion != "" && !semver.MatchString(m.MinAppVersion) {
		return bad("minAppVersion")
	}
	switch m.Type {
	case "editor", "publish", "feature":
		if !resourcePath(m.Main) {
			return bad("main path")
		}
	case "theme":
		if m.Main != "" {
			return bad("theme main forbidden")
		}
	default:
		return bad("plugin type")
	}
	c := m.Contributes
	if c == nil {
		c = map[string]json.RawMessage{}
	}
	_, editor := c["editor"]
	_, themes := c["themes"]
	_, targets := c["publishTargets"]
	if editor != (m.Type == "editor") || themes != (m.Type == "theme") || (targets && m.Type != "publish") {
		return bad("type and contributions disagree")
	}
	if m.Type == "editor" || m.Type == "theme" {
		for _, k := range []string{"commands", "panels", "statusItems", "settingsPage", "publishTargets"} {
			if _, ok := c[k]; ok {
				return bad("runtime contribution forbidden")
			}
		}
	}
	for k, v := range c {
		if k == "editor" {
			var o map[string]any
			if json.Unmarshal(v, &o) != nil || !requiredString(o, "name") {
				return bad("editor")
			}
			continue
		}
		if k == "settingsPage" {
			var o map[string]any
			if json.Unmarshal(v, &o) != nil || !requiredString(o, "view") {
				return bad(k)
			}
			view := o["view"].(string)
			if !localID.MatchString(view) || view == "dialog" {
				return bad("view id")
			}
			if words, ok := o["keywords"]; ok {
				a, ok := words.([]any)
				if !ok {
					return bad(k)
				}
				for _, v := range a {
					if _, ok := v.(string); !ok {
						return bad(k)
					}
				}
			}
			continue
		}
		switch k {
		case "commands", "settings", "panels", "statusItems", "publishTargets", "themes":
		default:
			return bad("unknown contribution " + k)
		}
		var entries []map[string]any
		if json.Unmarshal(v, &entries) != nil || entries == nil {
			return bad(k)
		}
		if k == "themes" && len(entries) == 0 {
			return bad("empty themes")
		}
		seen := map[string]bool{}
		for _, o := range entries {
			idKey := "id"
			if k == "settings" {
				idKey = "key"
			}
			id, ok := o[idKey].(string)
			if !ok || id == "" || seen[id] {
				return bad("duplicate or empty " + idKey)
			}
			seen[id] = true
			if k == "commands" {
				if !strings.HasPrefix(id, m.ID+".") || len(id) <= len(m.ID)+1 || !requiredString(o, "title") {
					return bad("command")
				}
			} else if k != "settings" && (!localID.MatchString(id) || id == "dialog") {
				return bad("local id")
			}
			switch k {
			case "panels":
				if !requiredString(o, "title") || !requiredString(o, "icon") {
					return bad(k)
				}
				icon := o["icon"].(string)
				if !strings.HasPrefix(icon, "reicon:") && (!resourcePath(icon) || !strings.HasSuffix(strings.ToLower(icon), ".svg")) {
					return bad("icon path")
				}
				if w, ok := o["window"]; ok {
					if _, ok := w.(bool); !ok {
						return bad("window")
					}
				}
			case "statusItems":
				if o["align"] != "left" && o["align"] != "right" {
					return bad(k)
				}
			case "themes":
				if !requiredString(o, "name") || !requiredString(o, "css") || (o["kind"] != "light" && o["kind"] != "dark") || !resourcePath(o["css"].(string)) {
					return bad(k)
				}
			case "settings":
				if !requiredString(o, "title") {
					return bad(k)
				}
				switch o["type"] {
				case "boolean":
					if _, ok := o["default"].(bool); !ok {
						return bad(k)
					}
				case "string":
					if _, ok := o["default"].(string); !ok {
						return bad(k)
					}
				case "number":
					n, ok := o["default"].(float64)
					if !ok {
						return bad(k)
					}
					for _, bound := range []string{"min", "max"} {
						if v, exists := o[bound]; exists {
							x, ok := v.(float64)
							if !ok || (bound == "min" && n < x) || (bound == "max" && n > x) {
								return bad(k)
							}
						}
					}
				case "enum":
					if !choices(o, "options") {
						return bad(k)
					}
				default:
					return bad("setting type")
				}
			case "publishTargets":
				if !requiredString(o, "name") || (o["mode"] != "api" && o["mode"] != "copy") {
					return bad(k)
				}
				if _, ok := o["needsAccount"].(bool); !ok {
					return bad(k)
				}
				targetKeys := map[string]bool{}
				if setup, ok := o["setup"]; ok {
					list, ok := setup.([]any)
					if !ok {
						return bad(k)
					}
					for _, v := range list {
						x, ok := v.(map[string]any)
						if !ok || !requiredString(x, "key") || !requiredString(x, "title") || x["type"] != "string" {
							return bad(k)
						}
						if _, ok := x["default"].(string); !ok {
							return bad(k)
						}
						if ph, exists := x["placeholder"]; exists {
							if _, ok := ph.(string); !ok {
								return bad(k)
							}
						}
						key := x["key"].(string)
						if targetKeys[key] || reservedKey(key) {
							return bad(k)
						}
						targetKeys[key] = true
					}
				}
				if opts, ok := o["options"]; ok {
					list, ok := opts.([]any)
					if !ok {
						return bad(k)
					}
					for _, v := range list {
						x, ok := v.(map[string]any)
						if !ok || !requiredString(x, "key") {
							return bad(k)
						}
						key := x["key"].(string)
						if targetKeys[key] || reservedKey(key) || !choices(x, "choices") {
							return bad(k)
						}
						targetKeys[key] = true
					}
				}
			}
		}
	}
	return m, nil
}
func reservedKey(k string) bool {
	return strings.HasPrefix(k, "$") || k == "__proto__" || k == "prototype" || k == "constructor"
}
func choices(o map[string]any, k string) bool {
	def, ok := o["default"].(string)
	if !ok {
		return false
	}
	list, ok := o[k].([]any)
	if !ok || len(list) == 0 {
		return false
	}
	found := false
	seen := map[string]bool{}
	for _, v := range list {
		x, ok := v.(map[string]any)
		if !ok || !requiredString(x, "value") || !requiredString(x, "label") {
			return false
		}
		val := x["value"].(string)
		if seen[val] {
			return false
		}
		seen[val] = true
		if val == def {
			found = true
		}
	}
	return found
}
