# Go middleware

Serve the output of the dictasset builder with Go 1.22 or later. The server uses the standard library. Codec binaries are build-time dependencies.

```go
import (
	"net/http"
	"os"

	"github.com/H4ad/dictasset/packages/go"
)

func frontend(directory string) (http.Handler, error) {
	files := os.DirFS(directory)
	assets, err := dictasset.Open(files, dictasset.Options{PublicBase: "/console"})
	if err != nil {
		return nil, err
	}
	static := http.StripPrefix("/console/", http.FileServerFS(files))
	return assets.Handler(static), nil
}
```

Mount the returned handler where it receives the full URL path, including `/console`. The fallback handles unlisted files and application routes. Pass `nil` for a 404 fallback. Place authentication, cache-control and CORS middleware outside the returned handler so those policies also apply to negotiated responses.

When a router or reverse proxy strips the public prefix, set `RequestBase` to the prefix the handler still receives. For example, this serves `/console/assets/…` and includes `/console/` in the browser's registration pattern.

```go
assets, err := dictasset.Open(files, dictasset.Options{
    PublicBase: "/console",
    RequestBase: "/",
})
if err != nil {
    return nil, err
}
return http.StripPrefix("/console", assets.Handler(http.FileServerFS(files))), nil
```

To embed a release, embed the generated directory with `//go:embed all:dist`, select its root with `fs.Sub(embedded, "dist")`, and pass that filesystem to `Open`. Keep each release directory immutable while serving requests and open a new index when switching releases.

At startup the middleware reads the manifest and indexes available representations. On each request it checks the selected sidecar's size, framing and dictionary digest before sending it. A missing or invalid sidecar falls back to the next acceptable representation. Range requests use the original asset when the client accepts identity. On filesystems with forward-only reads, a single range streams up to its end and a multipart request receives the full asset. Registration also works on a first release with no historical files.

Run `go test -race ./...` in the module for the Go suite. A checkout of the complete repository also supports `go test -race -tags=interop ./...`, which builds two releases with the JavaScript CLI and decodes responses over HTTP with both codecs.
