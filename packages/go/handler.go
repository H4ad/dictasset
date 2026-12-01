package dictasset

import (
	"bytes"
	"encoding/hex"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
)

// Handler serves manifest assets using their original public URL. Place cache
// policy, access control and CORS middleware outside this handler. Unlisted URLs
// and methods pass to next. A nil next responds with HTTP 404.
func (a *Assets) Handler(next http.Handler) http.Handler {
	if next == nil {
		next = http.NotFoundHandler()
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		urlPath := r.URL.Path
		normalized := privatePathKey(path.Clean("/" + strings.TrimPrefix(urlPath, "/")))
		if name, mounted := strings.CutPrefix(normalized, a.privateBase); mounted && a.private(name) {
			http.NotFound(w, r)
			return
		}

		name, mounted := strings.CutPrefix(urlPath, a.requestBase)
		if !mounted {
			next.ServeHTTP(w, r)
			return
		}

		// Validate relative to the mount before a static fallback can clean it again.
		if name != "" && !safePath(strings.TrimSuffix(name, "/")) {
			http.NotFound(w, r)
			return
		}

		asset, ok := a.assets[name]
		if !ok || (r.Method != http.MethodGet && r.Method != http.MethodHead) {
			next.ServeHTTP(w, r)
			return
		}

		h := w.Header()
		vary(h, "Accept-Encoding")
		if len(asset.Variants) > 0 {
			vary(h, "Available-Dictionary")
		}

		if asset.Registration != nil || len(asset.Variants) > 0 {
			vary(h, "Sec-Fetch-Site", "Sec-Fetch-Mode", "Origin")
		}

		offers := offers(asset, r, h)
		for _, offer := range offers {
			v := offer.representation
			file, content, randomAccess := a.open(v)
			if file == nil {
				continue
			}

			defer file.Close()
			if h.Get("Content-Type") == "" {
				kind := mime.TypeByExtension(path.Ext(name))
				if kind == "" {
					kind = "application/octet-stream"
				}

				h.Set("Content-Type", kind)
			}

			etag := "\"" + asset.SHA256 + "\""
			request := r
			if v.Encoding != "" {
				label := v.Encoding
				if v.Dictionary != "" {
					label += "-" + v.Dictionary
				}

				etag = "W/\"" + asset.SHA256 + "-" + label + "\""
				h.Set("Content-Encoding", v.Encoding)
			}

			allowRanges := randomAccess && v.Encoding == ""
			if !allowRanges && r.Header.Get("Range") != "" {
				request = r.Clone(r.Context())
				request.Header.Del("Range")
				request.Header.Del("If-Range")
			}

			h.Set("ETag", etag)
			output := &representationWriter{ResponseWriter: w, variant: v, allowRanges: allowRanges}
			if readable(r, h) {
				output.registration = asset.header
			}

			http.ServeContent(output, request, name, asset.modified, content)
			return
		}

		http.Error(w, "no acceptable representation", http.StatusNotAcceptable)
	})
}

type representationWriter struct {
	http.ResponseWriter
	variant      variant
	registration string
	allowRanges  bool
}

func (w *representationWriter) WriteHeader(status int) {
	h := w.Header()
	if w.registration != "" && (status == http.StatusOK || status == http.StatusNotModified) {
		h.Set("Use-As-Dictionary", w.registration)
	}

	if !w.allowRanges {
		h.Del("Accept-Ranges")
	}

	if w.variant.Encoding != "" {
		if status == http.StatusOK {
			// ServeContent only sets this itself for unencoded content.
			h.Set("Content-Length", strconv.FormatInt(w.variant.Size, 10))
		} else {
			h.Del("Content-Encoding")
		}
	}

	w.ResponseWriter.WriteHeader(status)
}

func (w *representationWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

// open checks the sidecar framing against the requested dictionary before any
// response headers are sent. randomAccess is true when ranges can start at an
// arbitrary offset without reading every preceding byte.
func (a *Assets) open(v variant) (file fs.File, content io.ReadSeeker, randomAccess bool) {
	f, err := a.files.Open(v.Path)
	if err != nil {
		return nil, nil, false
	}

	valid := false
	defer func() {
		if !valid {
			f.Close()
		}
	}()

	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() != v.Size {
		return nil, nil, false
	}

	var prefix []byte
	if v.Dictionary != "" {
		marker := magic(v.Encoding)
		prefix = make([]byte, len(marker)+32)
		_, err := io.ReadFull(f, prefix)
		if err != nil || string(prefix[:len(marker)]) != marker ||
			hex.EncodeToString(prefix[len(marker):]) != v.Dictionary {
			return nil, nil, false
		}
	}

	if at, ok := f.(io.ReaderAt); ok {
		valid = true
		return f, io.NewSectionReader(at, 0, v.Size), true
	}

	if s, ok := f.(io.ReadSeeker); ok {
		if len(prefix) > 0 {
			if _, err := s.Seek(0, io.SeekStart); err != nil {
				return nil, nil, false
			}
		}

		valid = true
		return f, s, true
	}

	// SectionReader answers ServeContent's size and position probes from metadata.
	// Only a body read advances the underlying stream.
	stream := &forwardReader{reader: io.MultiReader(bytes.NewReader(prefix), f)}
	valid = true
	return f, io.NewSectionReader(stream, 0, v.Size), false
}

type forwardReader struct {
	reader io.Reader
	offset int64
}

func (s *forwardReader) ReadAt(p []byte, offset int64) (int, error) {
	if offset != s.offset {
		return 0, fs.ErrInvalid
	}

	n, err := io.ReadFull(s.reader, p)
	s.offset += int64(n)
	return n, err
}

func vary(header http.Header, fields ...string) {
	values := header.Values("Vary")
	for _, key := range fields {
		found := false
		for _, v := range values {
			for _, s := range strings.Split(v, ",") {
				s = strings.TrimSpace(s)
				if s == "*" {
					return
				}

				if strings.EqualFold(s, key) {
					found = true
					break
				}
			}
		}

		if !found {
			values = append(values, key)
		}
	}

	header.Set("Vary", strings.Join(values, ", "))
}
