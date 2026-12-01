package dictasset

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

const (
	assetName           = "assets/editor-12345678.js"
	selector            = "assets/editor-*.js"
	consoleRegistration = `match="/console/assets/editor-*.js", match-dest=("script")`
)

var oldHash = sha256.Sum256([]byte("old version"))
var newBytes = []byte(strings.Repeat("current version\n", 12))
var newHash = sha256.Sum256(newBytes)
var hashHex = hex.EncodeToString(oldHash[:])
var available = ":" + base64.StdEncoding.EncodeToString(oldHash[:]) + ":"

func fixture(t *testing.T) fstest.MapFS {
	t.Helper()

	asset := assetEntry{
		Path:         assetName,
		Family:       "assets/editor.js",
		SHA256:       hex.EncodeToString(newHash[:]),
		Registration: &registration{Match: selector, Destination: "script"},
	}

	files := fstest.MapFS{assetName: &fstest.MapFile{Data: newBytes}}
	for _, encoding := range []string{"dcb", "dcz"} {
		name := assetName + "." + hashHex + "." + encoding
		data := append([]byte(magic(encoding)), oldHash[:]...)
		data = append(data, "test body"...)
		files[name] = &fstest.MapFile{Data: data}
		asset.Variants = append(asset.Variants, variant{
			Encoding:   encoding,
			Dictionary: hashHex,
			Path:       name,
			Size:       int64(len(data)),
		})
	}

	files["dictasset.json"] = &fstest.MapFile{
		Data: jsonBytes(t, manifest{Version: 1, Assets: []assetEntry{asset}}),
	}

	return files
}

func jsonBytes(t *testing.T, value any) []byte {
	t.Helper()

	b, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}

	return b
}

func get(
	t *testing.T,
	h http.Handler,
	method, target string,
	headers map[string]string,
) *httptest.ResponseRecorder {
	t.Helper()

	r := httptest.NewRequest(method, target, nil)
	for k, v := range headers {
		r.Header.Set(k, v)
	}

	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func newHandler(t *testing.T, files fs.FS, base string) http.Handler {
	t.Helper()

	assets, err := Open(files, Options{PublicBase: base})
	if err != nil {
		t.Fatal(err)
	}

	return assets.Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(418)
	}))
}

func TestRegistrationAndDelta(t *testing.T) {
	files := fixture(t)
	h := newHandler(t, files, "/console/")
	for _, tc := range []struct{ enc, dict, want string }{
		{"", "", ""},
		{"gzip", "", ""},
		{"dcz", available, "dcz"},
		{"dcz, dcb", available, "dcb"},
		{"dcz;q=1, dcb;q=0.1", available, "dcz"},
		{"dcb;q=0, *;q=1", available, ""},
		{"*", available, ""},
		{"dcb", "invalid", ""},
		{"dcb", ":" + base64.StdEncoding.EncodeToString(newHash[:]) + ":", ""},
	} {
		w := get(t, h, "GET", "/console/"+assetName, map[string]string{
			"Accept-Encoding":      tc.enc,
			"Available-Dictionary": tc.dict,
		})
		encoding := w.Header().Get("Content-Encoding")
		if w.Code != 200 || encoding != tc.want {
			t.Errorf("offer %q, hash %q: status %d, encoding %q", tc.enc, tc.dict, w.Code, encoding)
		}

		if tc.want == "" && !bytes.Equal(w.Body.Bytes(), newBytes) {
			t.Error("incorrect original")
		}

		if got := w.Header().Get("Use-As-Dictionary"); got != consoleRegistration {
			t.Errorf("registration %q", got)
		}

		vary := w.Header().Get("Vary")
		if !strings.Contains(vary, "Available-Dictionary") || !strings.Contains(vary, "Accept-Encoding") {
			t.Errorf("vary %q", vary)
		}
	}

	if got := get(t, h, "GET", "/else/"+assetName, nil).Code; got != 418 {
		t.Errorf("out-of-scope status %d", got)
	}
}

func TestRevalidationAndRange(t *testing.T) {
	h := newHandler(t, fixture(t), "")
	headers := map[string]string{"Accept-Encoding": "dcz", "Available-Dictionary": available}
	full := get(t, h, "GET", "/"+assetName, headers)
	head := get(t, h, "HEAD", "/"+assetName, headers)
	if full.Code != 200 || head.Body.Len() != 0 ||
		head.Header().Get("Content-Length") != full.Header().Get("Content-Length") {
		t.Fatal("HEAD disagrees with GET")
	}

	headers["If-None-Match"] = full.Header().Get("ETag")
	w := get(t, h, "GET", "/"+assetName, headers)
	if w.Code != 304 || w.Body.Len() != 0 || w.Header().Get("Use-As-Dictionary") == "" {
		t.Fatalf("conditional %d, headers %v", w.Code, w.Header())
	}

	delete(headers, "Available-Dictionary")
	if w := get(t, h, "GET", "/"+assetName, headers); w.Code != 200 {
		t.Fatalf("delta validator matched original, %d", w.Code)
	}

	delete(headers, "If-None-Match")
	headers["Available-Dictionary"] = available
	headers["Range"] = "bytes=0-6"
	w = get(t, h, "GET", "/"+assetName, headers)
	if w.Code != 206 || w.Body.String() != "current" || w.Header().Get("Use-As-Dictionary") != "" ||
		w.Header().Get("Content-Encoding") != "" {
		t.Fatalf("range %d %q", w.Code, w.Body.String())
	}
}

func TestPrivatePathsAndFallbacks(t *testing.T) {
	files := fixture(t)
	files[assetName+"."+hashHex+".dcb"].Data[0] = 0
	delete(files, assetName+"."+hashHex+".dcz")
	h := newHandler(t, files, "/console")
	w := get(t, h, "GET", "/console/"+assetName, map[string]string{
		"Accept-Encoding":      "dcz,dcb",
		"Available-Dictionary": available,
	})
	if w.Code != 200 || !bytes.Equal(w.Body.Bytes(), newBytes) {
		t.Fatal("did not degrade to original")
	}

	for _, name := range []string{
		"dictasset.json",
		".dictasset/dcb-v1.dcb",
		"assets/stale.dcz",
		"assets/../dictasset.json",
		"%2edictasset/dcb-v1.dcb",
	} {
		if got := get(t, h, "GET", "/console/"+name, nil).Code; got != 404 {
			t.Errorf("private %q: %d", name, got)
		}
	}

	if got := get(t, h, "POST", "/console/"+assetName, nil).Code; got != 418 {
		t.Errorf("POST %d", got)
	}
}

func TestFallbackReceivesOnlyValidMountPaths(t *testing.T) {
	h := newHandler(t, fixture(t), "/console/")
	for _, method := range []string{"GET", "HEAD", "POST"} {
		for _, target := range []string{"/console/", "/console/help/", "/console/settings", "/outside"} {
			if got := get(t, h, method, target, nil).Code; got != 418 {
				t.Errorf("%s %s: expected fallback, got %d", method, target, got)
			}
		}

		for _, target := range []string{"/console/help//topic", "/console/./help"} {
			if got := get(t, h, method, target, nil).Code; got != 404 {
				t.Errorf("%s %s: expected 404, got %d", method, target, got)
			}
		}
	}
}

func TestPrivateAliasesAndPublicNames(t *testing.T) {
	files := fixture(t)
	var m manifest
	if err := json.Unmarshal(files[manifestName].Data, &m); err != nil {
		t.Fatal(err)
	}

	// Older builds could list a case variant of the staging directory as public.
	legacy := ".DICTASSET/legacy.js"
	files[legacy] = &fstest.MapFile{Data: newBytes}
	m.Assets = append(m.Assets, assetEntry{
		Path: legacy, Family: legacy, SHA256: hex.EncodeToString(newHash[:]), Variants: []variant{},
	})
	files[manifestName].Data = jsonBytes(t, m)

	h := newHandler(t, files, "/console/")
	if got := get(t, h, "GET", "/console/"+assetName, nil); got.Code != 200 || !bytes.Equal(got.Body.Bytes(), newBytes) {
		t.Fatal("public asset unavailable in release containing a private alias")
	}

	for _, target := range []string{
		"/console/" + legacy,
		"/console/DictAsset.JSON",
		"/CONSOLE/.DICTASSET/metadata",
		"/console/assets/unlisted.DCZ",
		"/console/" + strings.ToUpper(assetName) + ".BR",
		"/console/" + assetName + ".GZ",
	} {
		if got := get(t, h, "HEAD", target, nil).Code; got != http.StatusNotFound {
			t.Errorf("private path %q: got %d", target, got)
		}
	}

	// Public lookup stays case-sensitive, and ordinary archives still reach the fallback.
	for _, name := range []string{strings.ToUpper(assetName), "downloads/ARCHIVE.GZ"} {
		if got := get(t, h, "GET", "/console/"+name, nil).Code; got != 418 {
			t.Errorf("public fallback %q: got %d", name, got)
		}
	}

	for name, want := range map[string]string{
		"Release. /App.js. ":    "release/app.js",
		"Release/App.js:stream": "release/app.js",
	} {
		if got := privatePathKey(name); got != want {
			t.Errorf("private key for %q = %q, want %q", name, got, want)
		}
	}
}

func TestFallbackHeadersAndCORS(t *testing.T) {
	h := newHandler(t, fixture(t), "")
	headers := map[string]string{
		"Available-Dictionary": available,
		"Accept-Encoding":      "dcb",
		"Sec-Fetch-Site":       "cross-site",
		"Sec-Fetch-Mode":       "cors",
		"Origin":               "https://app.example",
	}

	w := get(t, h, "GET", "/"+assetName, headers)
	if w.Header().Get("Content-Encoding") != "" {
		t.Fatal("cross-origin response used dictionary without CORS")
	}

	wrapped := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "public, max-age=60")
		w.Header().Set("Vary", "Origin")
		w.Header().Set("Access-Control-Allow-Origin", r.Header.Get("Origin"))
		h.ServeHTTP(w, r)
	})

	w = get(t, wrapped, "GET", "/"+assetName, headers)
	if w.Header().Get("Content-Encoding") != "dcb" ||
		w.Header().Get("Cache-Control") != "public, max-age=60" ||
		!strings.Contains(w.Header().Get("Vary"), "Origin") {
		t.Fatalf("lost host policy: %v", w.Header())
	}
}

func TestNegotiationOrdinary(t *testing.T) {
	files := fixture(t)
	files[assetName+".br"] = &fstest.MapFile{Data: []byte("br bytes")}
	files[assetName+".gz"] = &fstest.MapFile{Data: []byte("gzip bytes")}
	h := newHandler(t, files, "")
	for _, tc := range []struct {
		offer, encoding string
		status          int
	}{
		{"br, gzip", "br", 200},
		{"gzip, dcb;q=0.2", "gzip", 200},
		{"*", "br", 200},
		{"identity;q=1, dcb;q=0.1", "", 200},
		{"identity;q=0, *;q=0", "", 406},
	} {
		w := get(t, h, "GET", "/"+assetName, map[string]string{
			"Accept-Encoding":      tc.offer,
			"Available-Dictionary": available,
		})
		if w.Code != tc.status || w.Header().Get("Content-Encoding") != tc.encoding {
			t.Errorf("%q: %d, %q", tc.offer, w.Code, w.Header().Get("Content-Encoding"))
		}
	}
}

func TestRejectedManifest(t *testing.T) {
	for _, path := range []string{
		"../outside",
		"/abs",
		"file\\name",
		"dir//file",
		"dictasset.json",
		"assets/a.dcz",
	} {
		files := fixture(t)
		var m manifest
		if err := json.Unmarshal(files["dictasset.json"].Data, &m); err != nil {
			t.Fatal(err)
		}

		m.Assets[0].Path = path
		files["dictasset.json"].Data = jsonBytes(t, m)
		if _, err := Open(files, Options{}); err == nil {
			t.Errorf("accepted %q", path)
		}
	}
}

func TestNonSeekableFS(t *testing.T) {
	files := fixture(t)
	bodyReads := 0
	h := newHandler(t, streamFS{files, &bodyReads}, "")
	headers := map[string]string{
		"Available-Dictionary": available,
		"Accept-Encoding":      "dcb",
	}

	w := get(t, h, "GET", "/"+assetName, headers)
	if w.Code != 200 || w.Header().Get("Content-Encoding") != "dcb" ||
		!bytes.Equal(w.Body.Bytes(), files[assetName+"."+hashHex+".dcb"].Data) {
		t.Fatal("incorrect streamed dictionary response")
	}

	bodyReads = 0
	head := get(t, h, "HEAD", "/"+assetName, headers)
	if head.Code != 200 || head.Body.Len() != 0 || bodyReads != len(magic("dcb"))+32 {
		t.Fatalf("dictionary HEAD: status %d, read %d bytes", head.Code, bodyReads)
	}

	bodyReads = 0
	headers = map[string]string{"Range": "bytes=5-9"}
	head = get(t, h, "HEAD", "/"+assetName, headers)
	if head.Code != 200 || head.Body.Len() != 0 || bodyReads != 0 || head.Header().Get("Accept-Ranges") != "" {
		t.Fatalf("identity HEAD: status %d, read %d bytes", head.Code, bodyReads)
	}

	headers["If-None-Match"] = head.Header().Get("ETag")
	w = get(t, h, "GET", "/"+assetName, headers)
	if w.Code != 304 || w.Body.Len() != 0 || bodyReads != 0 {
		t.Fatalf("conditional identity: status %d, read %d bytes", w.Code, bodyReads)
	}

	delete(headers, "If-None-Match")
	w = get(t, h, "GET", "/"+assetName, headers)
	if w.Code != 200 || !bytes.Equal(w.Body.Bytes(), newBytes) || bodyReads != len(newBytes) ||
		w.Header().Get("Accept-Ranges") != "" || w.Header().Get("Content-Range") != "" {
		t.Fatalf("single range: status %d, read %d bytes", w.Code, bodyReads)
	}

	headers["Range"] = "bytes=10-15,0-4"
	w = get(t, h, "GET", "/"+assetName, headers)
	if w.Code != 200 || !bytes.Equal(w.Body.Bytes(), newBytes) {
		t.Fatal("multipart request on streaming filesystem did not receive the full asset")
	}
}

func TestReaderAtRange(t *testing.T) {
	files := fixture(t)
	bytesRead := 0
	h := newHandler(t, readerAtFS{files, &bytesRead}, "")
	bytesRead = 0

	w := get(t, h, "GET", "/"+assetName, map[string]string{"Range": "bytes=5-9"})
	if w.Code != 206 || !bytes.Equal(w.Body.Bytes(), newBytes[5:10]) ||
		w.Header().Get("Accept-Ranges") != "bytes" || bytesRead != 5 {
		t.Fatalf("random access range: status %d, read %d bytes", w.Code, bytesRead)
	}
}

type readerAtFS struct {
	fstest.MapFS
	bytesRead *int
}

func (s readerAtFS) Open(name string) (fs.File, error) {
	f, err := s.MapFS.Open(name)
	if err != nil {
		return nil, err
	}

	return readerAtFile{streamFile{f, s.bytesRead}, bytes.NewReader(s.MapFS[name].Data)}, nil
}

type readerAtFile struct {
	streamFile
	reader io.ReaderAt
}

func (f readerAtFile) ReadAt(p []byte, offset int64) (int, error) {
	n, err := f.reader.ReadAt(p, offset)
	*f.bytesRead += n
	return n, err
}

type streamFS struct {
	fs.FS
	bytesRead *int
}

type streamFile struct {
	fs.File
	bytesRead *int
}

func (f streamFile) Read(p []byte) (int, error) {
	n, err := f.File.Read(p)
	*f.bytesRead += n
	return n, err
}

func (s streamFS) Open(path string) (fs.File, error) {
	f, err := s.FS.Open(path)
	if err != nil {
		return nil, err
	}

	return streamFile{f, s.bytesRead}, nil
}

func TestRepresentationPreconditions(t *testing.T) {
	h := newHandler(t, fixture(t), "")
	headers := map[string]string{"Available-Dictionary": available, "Accept-Encoding": "dcb"}
	w := get(t, h, "GET", "/"+assetName, headers)
	if w.Header().Get("Accept-Ranges") != "" {
		t.Fatalf("advertised range on dictionary variant")
	}

	headers["If-Match"] = w.Header().Get("ETag")
	w = get(t, h, "GET", "/"+assetName, headers)
	if w.Code != 412 ||
		w.Header().Get("Content-Length") != "" ||
		w.Header().Get("Content-Encoding") != "" ||
		w.Header().Get("Use-As-Dictionary") != "" {
		t.Fatalf("invalid precondition response: %d %v", w.Code, w.Header())
	}

	delete(headers, "If-Match")
	headers["Range"] = "bytes=999999-"
	w = get(t, h, "GET", "/"+assetName, headers)
	if w.Code != 416 || w.Header().Get("Use-As-Dictionary") != "" {
		t.Fatalf("invalid range response: %d", w.Code)
	}
}

func TestPublicBaseAndEscaping(t *testing.T) {
	files := fixture(t)
	for _, mount := range []string{
		"//assets",
		"/a/../b",
		"/a/%2e%2e/b",
		"/a%",
		"relative",
	} {
		if _, err := Open(files, Options{PublicBase: mount}); err == nil {
			t.Errorf("accepted public base %q", mount)
		}
	}

	h := newHandler(t, files, "/site%20(a)+")
	w := get(t, h, "GET", "/site%20(a)+/"+assetName, nil)
	const wantRegistration = `match="/site%20\\(a\\)\\+/assets/editor-*.js", match-dest=("script")`
	if got := w.Header().Get("Use-As-Dictionary"); got != wantRegistration {
		t.Errorf("public pattern %q", got)
	}
}

func TestRouterStripsPublicPrefix(t *testing.T) {
	index, err := Open(fixture(t), Options{PublicBase: "/console", RequestBase: "/"})
	if err != nil {
		t.Fatal(err)
	}

	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(r.URL.Path))
	})

	h := http.StripPrefix("/console", index.Handler(next))
	w := get(t, h, "GET", "/console/"+assetName, map[string]string{
		"Accept-Encoding":      "dcz",
		"Available-Dictionary": available,
	})
	if w.Code != 200 || w.Header().Get("Content-Encoding") != "dcz" ||
		w.Header().Get("Use-As-Dictionary") != consoleRegistration {
		t.Fatalf("lost registration or delta behind stripped mount: %d, %v", w.Code, w.Header())
	}

	if got := get(t, h, "GET", "/console/settings", nil).Body.String(); got != "/settings" {
		t.Fatalf("fallback received %q", got)
	}

	if got := get(t, h, "GET", "/console/dictasset.json", nil).Code; got != 404 {
		t.Fatalf("manifest status %d behind stripped mount", got)
	}
}
