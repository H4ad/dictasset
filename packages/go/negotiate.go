package dictasset

import (
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

type offer struct {
	quality        float64
	size           int64
	representation variant
}

type preferences map[string]float64

var qvalue = regexp.MustCompile(`^(0(\.[0-9]{0,3})?|1(\.0{0,3})?)$`)

func parseOffer(header []string) preferences {
	p := preferences{}
	for _, line := range header {
		for _, item := range strings.Split(line, ",") {
			fields := strings.Split(item, ";")
			encoding := strings.ToLower(strings.TrimSpace(fields[0]))
			q := 1.0
			for _, param := range fields[1:] {
				key, value, _ := strings.Cut(param, "=")
				if strings.EqualFold(strings.TrimSpace(key), "q") {
					q = 0
					if value = strings.TrimSpace(value); qvalue.MatchString(value) {
						q, _ = strconv.ParseFloat(value, 64)
					}
				}
			}

			p[encoding] = q
		}
	}

	return p
}

func (p preferences) quality(enc string) float64 {
	if q, ok := p[enc]; ok {
		return q
	}

	switch enc {
	case "identity":
		if q, ok := p["*"]; ok && q == 0 {
			return 0
		}

		return 0.0001 // implicit identity is the last resort
	case "gzip", "br":
		return p["*"]
	default:
		return 0
	}
}

func dictionary(header []string) string {
	if len(header) != 1 {
		return ""
	}

	s := strings.TrimSpace(header[0])
	if len(s) != 46 || s[0] != ':' || s[45] != ':' {
		return ""
	}

	b, err := base64.StdEncoding.Strict().DecodeString(s[1:45])
	if err != nil || len(b) != 32 {
		return ""
	}

	return hex.EncodeToString(b)
}

func readable(r *http.Request, h http.Header) bool {
	switch r.Header.Get("Sec-Fetch-Site") {
	case "", "same-origin":
		return true
	}

	switch r.Header.Get("Sec-Fetch-Mode") {
	case "", "navigate", "same-origin":
		return true
	case "cors":
		origin := r.Header.Get("Origin")
		allow := h.Get("Access-Control-Allow-Origin")
		return origin != "" && (allow == "*" || allow == origin)
	default:
		return false
	}
}

func offers(asset assetEntry, req *http.Request, h http.Header) []offer {
	p := parseOffer(req.Header.Values("Accept-Encoding"))
	var list []offer

	for _, ordinary := range asset.ordinary {
		enc := ordinary.Encoding
		if enc == "" {
			enc = "identity"
		}

		if q := p.quality(enc); q > 0 {
			list = append(list, offer{q, ordinary.Size, ordinary})
			if enc == "identity" && req.Header.Get("Range") != "" {
				return list
			}
		}
	}

	hash := dictionary(req.Header.Values("Available-Dictionary"))
	if hash != "" && readable(req, h) {
		for _, v := range asset.Variants {
			if q := p.quality(v.Encoding); v.Dictionary == hash && q > 0 {
				list = append(list, offer{q, v.Size, v})
			}
		}
	}

	sort.SliceStable(list, func(i, j int) bool {
		if list[i].quality != list[j].quality {
			return list[i].quality > list[j].quality
		}

		return list[i].size < list[j].size
	})

	return list
}
