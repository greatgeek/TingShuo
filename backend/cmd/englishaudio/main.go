// Run explicitly from backend/ after editing courses.json. Only original
// English lines, terms and examples are sent to the configured speech service.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/greatgeek/TingShuo/backend/pkg/envcfg"
	"github.com/greatgeek/TingShuo/backend/pkg/ttsclient"
	"os"
	"path/filepath"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func run() error {
	if err := envcfg.Load(".env.dev", ".env"); err != nil {
		return err
	}
	key, err := envcfg.MustGet("AZURE_SPEECH_KEY")
	if err != nil {
		return err
	}
	region, err := envcfg.MustGet("AZURE_SPEECH_REGION")
	if err != nil {
		return err
	}
	client := ttsclient.New(key, region)
	var courses []struct {
		ID           string
		Lines, Words []struct{ Text, Example string }
	}
	data, err := os.ReadFile("internal/english/courses.json")
	if err != nil {
		return err
	}
	if err = json.Unmarshal(data, &courses); err != nil {
		return err
	}
	dir := "../web/english/audio"
	if err = os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	voices := []string{"en-US-JennyNeural", "en-US-GuyNeural"}
	save := func(id, txt string, voice int) error {
		p := filepath.Join(dir, id+".mp3")
		if b, e := os.ReadFile(p); e == nil && ttsclient.ValidMP3(b) {
			return nil
		}
		b, e := client.Synthesize(context.Background(), txt, voices[voice], 1)
		if e != nil || !ttsclient.ValidMP3(b) {
			return fmt.Errorf("synthesis failed at %s: %v", id, e)
		}
		return os.WriteFile(p, b, 0644)
	}
	for _, c := range courses {
		for i, l := range c.Lines {
			if err = save(fmt.Sprintf("%s-s%d", c.ID, i), l.Text, i%2); err != nil {
				return err
			}
		}
		for i, w := range c.Words {
			if err = save(fmt.Sprintf("%s-w%d", c.ID, i), w.Text, 0); err != nil {
				return err
			}
			if err = save(fmt.Sprintf("%s-x%d", c.ID, i), w.Example, 1); err != nil {
				return err
			}
		}
		fmt.Println(c.ID, len(c.Lines)+len(c.Words)*2)
	}
	return nil
}
