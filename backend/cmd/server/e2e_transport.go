//go:build e2e

package main

import (
	"fmt"
	"net/http"
	"net/url"
	"os"
)

// Only the E2E binary redirects Azure's fixed URL. All other default-client
// traffic must already target the same local fixture server.
type localTransport struct {
	upstream *url.URL
	base     http.RoundTripper
}

func (t localTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL.Host == "e2e.tts.speech.microsoft.com" {
		r = r.Clone(r.Context())
		r.URL.Scheme, r.URL.Host, r.Host = "http", t.upstream.Host, t.upstream.Host
	}
	if r.URL.Scheme != "http" || r.URL.Host != t.upstream.Host {
		return nil, fmt.Errorf("e2e blocked outbound HTTP to %s", r.URL.Host)
	}
	return t.base.RoundTrip(r)
}

func init() {
	u, err := url.Parse(os.Getenv("S3_ENDPOINT"))
	if err != nil || u.Scheme != "http" || u.Hostname() != "127.0.0.1" || u.Port() == "" {
		panic("e2e requires a loopback fixture server")
	}
	http.DefaultTransport = localTransport{u, http.DefaultTransport}
}
