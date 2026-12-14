package main

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/greatgeek/TingShuo/backend/internal/podcast"
	"github.com/greatgeek/TingShuo/backend/pkg/doubaopod"
)

type azureClient struct {
	http     *http.Client
	endpoint string
	key      string
	voices   map[string]string
	rate     string
	rateB    string
	rateJA   string
	pauseMS  int
}

var (
	azureRegion = regexp.MustCompile("^[a-z0-9]+$")
	xmlText     = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")
	xmlAttr     = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", "\"", "&quot;")
)

func newAzureClient() (*azureClient, error) {
	region := strings.ToLower(strings.TrimSpace(os.Getenv("AZURE_SPEECH_REGION")))
	key := strings.TrimSpace(os.Getenv("AZURE_SPEECH_KEY"))
	if key == "" || !azureRegion.MatchString(region) {
		return nil, errors.New("请设置 AZURE_SPEECH_KEY 和有效的 AZURE_SPEECH_REGION")
	}
	pauseMS := 200
	if value := os.Getenv("AZURE_PAUSE_MS"); value != "" {
		parsed, err := strconv.Atoi(value)
		pauseMS = 0
		if err == nil && parsed > 0 {
			pauseMS = parsed
		}
	}
	return &azureClient{
		http: &http.Client{
			Timeout: 60 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		endpoint: "https://" + region + ".tts.speech.microsoft.com/cognitiveservices/v1",
		key:      key,
		voices: map[string]string{
			podcast.RoleA: envOrDefault("AZURE_VOICE_A", "zh-CN-XiaoxiaoMultilingualNeural"),
			podcast.RoleB: envOrDefault("AZURE_VOICE_B", "ja-JP-MasaruMultilingualNeural"),
		},
		rate:    envOrDefault("AZURE_RATE", "+40%"),
		rateB:   envOrDefault("AZURE_RATE_B", "+40%"),
		rateJA:  envOrDefault("AZURE_RATE_JA", "+0%"),
		pauseMS: pauseMS,
	}, nil
}

func envOrDefault(name, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(name)); value != "" {
		return value
	}
	return fallback
}

func isKana(r rune) bool {
	// U+3040–U+30FF includes the prolonged sound mark and middle dot.
	return r >= 0x3040 && r <= 0x30FF || r >= 0xFF66 && r <= 0xFF9F
}

func prosodyRuns(text, rateZH, rateJA string, pauseMS int) string {
	rateZH = xmlAttr.Replace(rateZH)
	rateJA = xmlAttr.Replace(rateJA)
	var result strings.Builder
	writeRun := func(run string, kana bool) {
		lang, rate := "zh-CN", rateZH
		if kana {
			lang, rate = "ja-JP", rateJA
		}
		fmt.Fprintf(&result, `<lang xml:lang="%s"><prosody rate="%s">%s</prosody></lang>`, lang, rate, xmlText.Replace(run))
	}

	start := 0
	inKana := false
	for i, r := range text {
		kana := isKana(r)
		if kana != inKana {
			if i > start {
				writeRun(text[start:i], inKana)
			}
			start = i
			inKana = kana
		}
		if pauseMS > 0 && strings.ContainsRune("、，。！？；：…—．,!?;:", r) {
			end := i + utf8.RuneLen(r)
			if end < len(text) {
				writeRun(text[start:end], inKana)
				fmt.Fprintf(&result, `<break time="%dms"/>`, pauseMS)
				start = end
			}
		}
	}
	if start < len(text) {
		writeRun(text[start:], inKana)
	}
	return result.String()
}

func (c *azureClient) synthesizeLine(line scriptLine) ([]byte, int64, error) {
	rateZH := c.rate
	if line.Role == podcast.RoleB {
		rateZH = c.rateB
	}
	ssml := fmt.Sprintf(`<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-CN"><voice name="%s">%s<break time="%dms"/></voice></speak>`,
		xmlAttr.Replace(c.voices[line.Role]), prosodyRuns(line.Text, rateZH, c.rateJA, c.pauseMS), line.trailingBreak)

	var err error
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			time.Sleep(time.Duration(attempt) * 500 * time.Millisecond)
		}
		var audio []byte
		var duration int64
		audio, duration, err = c.requestMP3(ssml, line.trailingBreak)
		if err == nil {
			return audio, duration, nil
		}
	}
	return nil, 0, fmt.Errorf("Azure 合成尝试 3 次后失败：%w", err)
}

func (c *azureClient) requestMP3(ssml string, trailingBreak int64) ([]byte, int64, error) {
	req, err := http.NewRequest(http.MethodPost, c.endpoint, strings.NewReader(ssml))
	if err != nil {
		return nil, 0, errors.New("无法创建请求（无 HTTP 状态码）")
	}
	req.Header.Set("Ocp-Apim-Subscription-Key", c.key)
	req.Header.Set("Content-Type", "application/ssml+xml; charset=utf-8")
	req.Header.Set("X-Microsoft-OutputFormat", "audio-24khz-96kbitrate-mono-mp3")
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, 0, fmt.Errorf("请求失败（无 HTTP 状态码）：%w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, 0, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	audio, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, 0, fmt.Errorf("HTTP %d，读取 MP3：%w", resp.StatusCode, err)
	}
	duration := doubaopod.MP3DurationMS(audio)
	if duration <= trailingBreak {
		return nil, 0, fmt.Errorf("HTTP %d，MP3 时长 %d ms 不足以包含 %d ms 的行尾停顿", resp.StatusCode, duration, trailingBreak)
	}
	return audio, duration, nil
}
