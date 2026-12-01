// Package dictasset serves static build output prepared by the dictasset builder.
package dictasset

import (
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"net/url"
	"path"
	"strings"
	"time"
	"unicode"
)

const manifestName = "dictasset.json"

// Options configures the public mount of a filesystem containing dictasset.json.
type Options struct {
	// PublicBase is the URL path to the build directory, for example "/console".
	// Its zero value mounts at the origin root.
	PublicBase string
	// RequestBase is the prefix still present on incoming request paths. It
	// defaults to PublicBase. Set "/" behind a router that strips the mount.
	RequestBase string
}

// Assets is an immutable index of one release. A single index is safe for
// concurrent requests. Open a new index when activating another release.
type Assets struct {
	files          fs.FS
	requestBase    string
	privateBase    string
	assets         map[string]assetEntry
	sidecarSources map[string]struct{}
}

type manifest struct {
	Version int          `json:"version"`
	Assets  []assetEntry `json:"assets"`
}

type assetEntry struct {
	Path         string        `json:"path"`
	Family       string        `json:"family"`
	SHA256       string        `json:"sha256"`
	Registration *registration `json:"registration,omitempty"`
	Variants     []variant     `json:"variants"`
	header       string
	ordinary     []variant
	modified     time.Time
}

type registration struct {
	Match       string `json:"match"`
	Destination string `json:"destination"`
}

type variant struct {
	Encoding   string `json:"encoding"`
	Dictionary string `json:"dictionary"`
	Path       string `json:"path"`
	Size       int64  `json:"size"`
}

// Open reads the manifest from the root of files. Supply an immutable build
// directory (os.DirFS), an embed.FS, or a subtree selected with fs.Sub.
func Open(files fs.FS, options Options) (*Assets, error) {
	if files == nil {
		return nil, fmt.Errorf("dictasset: missing filesystem")
	}

	publicBase, err := mountPath(options.PublicBase)
	if err != nil {
		return nil, fmt.Errorf("dictasset: public base: %w", err)
	}

	requestBase := publicBase
	if options.RequestBase != "" {
		requestBase, err = mountPath(options.RequestBase)
		if err != nil {
			return nil, fmt.Errorf("dictasset: request base: %w", err)
		}
	}

	reader := newReleaseReader(files)
	if !reader.allowed(manifestName) {
		return nil, fmt.Errorf("dictasset: missing manifest or symbolic link")
	}

	raw, err := fs.ReadFile(files, manifestName)
	if err != nil {
		return nil, fmt.Errorf("dictasset: %w", err)
	}

	var m manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, fmt.Errorf("dictasset: decode manifest: %w", err)
	}

	if m.Version != 1 || m.Assets == nil {
		return nil, fmt.Errorf("dictasset: expected a version 1 asset list")
	}

	result := &Assets{
		files:          files,
		requestBase:    requestBase,
		privateBase:    privatePathKey(requestBase),
		assets:         make(map[string]assetEntry, len(m.Assets)),
		sidecarSources: make(map[string]struct{}, len(m.Assets)),
	}

	for _, a := range m.Assets {
		if !safePath(a.Path) || privatePath(a.Path) ||
			!validHash(a.SHA256) || a.Family == "" || a.Variants == nil {
			return nil, fmt.Errorf("dictasset: invalid asset %q", a.Path)
		}

		if _, known := result.assets[a.Path]; known {
			return nil, fmt.Errorf("dictasset: repeated asset %q", a.Path)
		}

		if reg := a.Registration; reg != nil {
			before, after, wild := strings.Cut(reg.Match, "*")
			validPattern := wild && !strings.Contains(after, "*") && safePath(reg.Match)
			validDestination := reg.Destination == "script" || reg.Destination == "style"
			matchesPath := strings.HasPrefix(a.Path, before) && strings.HasSuffix(a.Path, after) &&
				len(a.Path) >= len(before)+len(after)
			if !validPattern || !validDestination || !matchesPath {
				return nil, fmt.Errorf("dictasset: invalid registration for %q", a.Path)
			}

			pattern := patternLiteral(publicBase+before) + "*" + patternLiteral(after)
			a.header = fmt.Sprintf("match=%q, match-dest=(%q)", pattern, reg.Destination)
		}

		identity, err := reader.file(a.Path, "")
		if err != nil {
			return nil, fmt.Errorf("dictasset: %s: %w", a.Path, err)
		}

		a.modified = identity.mod
		a.ordinary = []variant{identity.item}
		for _, sibling := range []struct{ ext, enc string }{
			{".br", "br"},
			{".gz", "gzip"},
		} {
			if other, err := reader.file(a.Path+sibling.ext, sibling.enc); err == nil {
				a.ordinary = append(a.ordinary, other.item)
			}
		}

		seen := map[string]bool{}
		list := make([]variant, 0, len(a.Variants))
		for _, v := range a.Variants {
			expectedPath := a.Path + "." + v.Dictionary + "." + v.Encoding
			if magic(v.Encoding) == "" || !validHash(v.Dictionary) || v.Path != expectedPath || v.Size <= 0 {
				return nil, fmt.Errorf("dictasset: invalid variant for %q", a.Path)
			}

			key := v.Dictionary + ":" + v.Encoding
			if seen[key] {
				return nil, fmt.Errorf("dictasset: duplicate %s variant for %q", v.Encoding, a.Path)
			}

			seen[key] = true
			if f, err := reader.file(v.Path, v.Encoding); err == nil && v.Size == f.item.Size {
				list = append(list, v)
			}
		}

		a.Variants = list
		result.assets[a.Path] = a
		result.sidecarSources[privatePathKey(a.Path)] = struct{}{}
	}

	return result, nil
}

func mountPath(raw string) (string, error) {
	if raw == "" || raw == "/" {
		return "/", nil
	}

	if !strings.HasPrefix(raw, "/") || strings.ContainsAny(raw, "?#\\ \t\r\n") {
		return "", fmt.Errorf("invalid mount %q", raw)
	}

	segments := strings.Split(strings.TrimSuffix(raw[1:], "/"), "/")
	for i, segment := range segments {
		s, err := url.PathUnescape(segment)
		if err != nil || !safePath(s) || strings.ContainsAny(s, "/*") {
			return "", fmt.Errorf("invalid mount %q", raw)
		}

		segments[i] = s
	}

	return "/" + strings.Join(segments, "/") + "/", nil
}

func safePath(s string) bool {
	return s != "." && fs.ValidPath(s) && !strings.ContainsAny(s, "\\?#") &&
		strings.IndexFunc(s, unicode.IsControl) == -1
}

// Fallback filesystems can fold case, ignore trailing dots and spaces, or
// recognize Windows stream names. Use their aliases only for private checks.
func privatePathKey(name string) string {
	name = strings.ToLower(name)
	if !strings.ContainsAny(name, ": ") && !strings.Contains(name, "./") && !strings.HasSuffix(name, ".") {
		return name
	}

	parts := strings.Split(name, "/")
	for i, part := range parts {
		file, _, _ := strings.Cut(part, ":")
		parts[i] = strings.TrimRight(file, " .")
	}

	return strings.Join(parts, "/")
}

func privatePath(s string) bool {
	return s == manifestName || s == ".dictasset" || strings.HasPrefix(s, ".dictasset/") ||
		strings.HasSuffix(s, ".dcb") || strings.HasSuffix(s, ".dcz")
}

func validHash(s string) bool {
	if len(s) != 64 || strings.ToLower(s) != s {
		return false
	}

	_, err := hex.DecodeString(s)
	return err == nil
}

func magic(encoding string) string {
	switch encoding {
	case "dcb":
		return "\xffDCB"
	case "dcz":
		return "\x5e\x2a\x4d\x18\x20\x00\x00\x00"
	}

	return ""
}

func patternLiteral(s string) string {
	// URLPattern interprets several punctuation characters as operators.
	// Escape path data for URL serialization before quoting these literals.
	escaped := (&url.URL{Path: s}).EscapedPath()

	// The WHATWG URL path serializer leaves these characters literal. Go's
	// default path escaping encodes them. URLPattern matches the serialized URL.
	pathEscapes := strings.NewReplacer("%28", "(", "%29", ")", "%27", "'", "%21", "!", "%2A", "*")
	operators := strings.NewReplacer(
		"+", `\+`,
		":", `\:`,
		"*", `\*`,
		"(", `\(`,
		")", `\)`,
		"{", `\{`,
		"}", `\}`,
	)
	return operators.Replace(pathEscapes.Replace(escaped))
}

func (a *Assets) private(s string) bool {
	if privatePath(s) {
		return true
	}

	switch path.Ext(s) {
	case ".br", ".gz":
		_, ok := a.sidecarSources[strings.TrimSuffix(s, path.Ext(s))]
		return ok
	}

	return false
}
