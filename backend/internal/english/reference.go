package english

import (
	"net/http"
	"os"
	"path/filepath"
)

// Reference is opt-in on the loopback preview only. No NAS directory or
// user-supplied paths are exposed through the public static file server.
func referenceDir() string {
	if os.Getenv("APP_ENV") != "test" || os.Getenv("LISTEN_ADDR") != "127.0.0.1:8092" {
		return ""
	}
	return os.Getenv("TS_UNIT33_PREVIEW")
}
func (h *Handler) Reference(w http.ResponseWriter, r *http.Request) {
	dir := referenceDir()
	track := r.URL.Query().Get("track")
	if dir == "" || (track != "B59" && track != "B60") {
		http.NotFound(w, r)
		return
	}
	http.ServeFile(w, r, filepath.Join(dir, track+".mp3"))
}
