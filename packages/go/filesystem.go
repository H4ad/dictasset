package dictasset

import (
	"io/fs"
	"strings"
	"time"
)

// Index release metadata once, avoiding repeated directory scans on requests.
// For directory-aware stores, refuse symlinks in any component. An abstract FS
// exposing only Open controls its own resolution and object types.
type releaseReader struct {
	files fs.FS
	dirs  map[string]map[string]fs.FileMode
}

func newReleaseReader(files fs.FS) *releaseReader {
	return &releaseReader{files: files, dirs: map[string]map[string]fs.FileMode{}}
}

func (r *releaseReader) allowed(path string) bool {
	reader, ok := r.files.(fs.ReadDirFS)
	if !ok {
		return true
	}

	dir := "."
	for _, part := range strings.Split(path, "/") {
		entries, ok := r.dirs[dir]
		if !ok {
			list, err := reader.ReadDir(dir)
			if err != nil {
				return false
			}

			entries = map[string]fs.FileMode{}
			for _, entry := range list {
				entries[entry.Name()] = entry.Type()
			}

			r.dirs[dir] = entries
		}

		mode, found := entries[part]
		if !found || mode&fs.ModeSymlink != 0 {
			return false
		}

		if dir == "." {
			dir = part
		} else {
			dir += "/" + part
		}
	}

	return true
}

type storedFile struct {
	item variant
	mod  time.Time
}

func (r *releaseReader) file(name, enc string) (storedFile, error) {
	if !r.allowed(name) {
		return storedFile{}, fs.ErrNotExist
	}

	info, err := fs.Stat(r.files, name)
	if err != nil {
		return storedFile{}, err
	}

	if !info.Mode().IsRegular() {
		return storedFile{}, fs.ErrInvalid
	}

	return storedFile{
		item: variant{Path: name, Encoding: enc, Size: info.Size()},
		mod:  info.ModTime(),
	}, nil
}
