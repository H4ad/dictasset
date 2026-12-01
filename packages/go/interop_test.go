//go:build interop

package dictasset

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// TestBuiltReleases consumes the production JavaScript CLI with the same
// artifacts a deployment packages. It requires Node, brotli and zstd.
func TestBuiltReleases(t *testing.T) {
	cli, err := filepath.Abs("../../src/cli.js")
	if err != nil {
		t.Fatal(err)
	}

	var script strings.Builder
	for i := 0; i < 1000; i++ {
		s := sha256.Sum256([]byte(strconv.Itoa(i)))
		script.WriteString("console.log('" + hex.EncodeToString(s[:]) + "');\n")
	}

	old := []byte(script.String())
	changed := append(bytes.Clone(old), []byte("console.log('upgrade');\n")...)
	before, after := t.TempDir(), t.TempDir()
	oldPath := writeRelease(t, before, "editor-11111111.js", old)
	writeRelease(t, after, "editor-22222222.js", changed)

	run := func(args ...string) {
		t.Helper()

		cmd := exec.Command("node", append([]string{cli, "build"}, args...)...)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("build failed: %s: %v", out, err)
		}
	}

	run("--out", before)
	run("--out", after, "--previous", before)

	start := func(root string) *httptest.Server {
		t.Helper()

		index, err := Open(os.DirFS(root), Options{PublicBase: "/app"})
		if err != nil {
			t.Fatal(err)
		}

		server := httptest.NewServer(index.Handler(nil))
		t.Cleanup(server.Close)
		return server
	}

	oldServer := start(before)
	newServer := start(after)

	fetch := func(url, codec, hash string) (http.Header, []byte) {
		t.Helper()

		r, err := http.NewRequest("GET", url, nil)
		if err != nil {
			t.Fatal(err)
		}

		r.Header.Set("Accept-Encoding", codec)
		if hash != "" {
			r.Header.Set("Available-Dictionary", hash)
		}

		resp, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}

		defer resp.Body.Close()
		body, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatal(err)
		}

		if resp.StatusCode != 200 {
			t.Fatalf("HTTP %d", resp.StatusCode)
		}

		return resp.Header, body
	}

	seedHeaders, seed := fetch(oldServer.URL+"/app/assets/editor-11111111.js", "identity", "")
	const wantRegistration = `match="/app/assets/editor-*.js", match-dest=("script")`
	if got := seedHeaders.Get("Use-As-Dictionary"); got != wantRegistration {
		t.Fatalf("first release registration %q", got)
	}

	dict := sha256.Sum256(seed)
	sfHash := ":" + base64.StdEncoding.EncodeToString(dict[:]) + ":"
	target := newServer.URL + "/app/assets/editor-22222222.js"
	_, fresh := fetch(target, "identity", "")
	if !bytes.Equal(fresh, changed) {
		t.Fatal("incorrect fresh response")
	}

	for _, codec := range []string{"dcb", "dcz"} {
		t.Run(codec, func(t *testing.T) {
			h, encoded := fetch(target, codec, sfHash)
			if h.Get("Content-Encoding") != codec {
				t.Fatalf("expected %s, received %q", codec, h.Get("Content-Encoding"))
			}

			prefix := append([]byte(magic(codec)), dict[:]...)
			if !bytes.HasPrefix(encoded, prefix) {
				t.Fatal("incorrect dictionary hash or magic")
			}

			var decode *exec.Cmd
			if codec == "dcz" {
				decode = exec.Command("zstd", "-d", "-q", "-c", "-D", oldPath)
			} else {
				decode = exec.Command("brotli", "-d", "-c", "-D", oldPath)
			}

			decode.Stdin = bytes.NewReader(encoded[len(prefix):])
			result, err := decode.Output()
			if err != nil {
				t.Fatal(err)
			}

			if !bytes.Equal(result, changed) {
				t.Fatal("decoded response differs from the release")
			}
		})
	}
}

func writeRelease(t *testing.T, dir, name string, data []byte) string {
	t.Helper()

	assets := filepath.Join(dir, "assets")
	if err := os.Mkdir(assets, 0755); err != nil {
		t.Fatal(err)
	}

	file := filepath.Join(assets, name)
	if err := os.WriteFile(file, data, 0644); err != nil {
		t.Fatal(err)
	}

	return file
}
