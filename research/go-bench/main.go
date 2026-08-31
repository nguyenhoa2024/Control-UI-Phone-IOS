// Phép đo: lấy ảnh màn hình từ NHIỀU phone song song rồi băm để so đổi.
// Đây đúng là phần việc TĂNG THEO SỐ MÁY trong hệ hiện tại (lưới Control All).
// Mục đích: so Go với Node trên CÙNG dàn phone, cùng lúc — để quyết định có nên chuyển hay không.
package main

import (
	"crypto/md5"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"runtime"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type result struct {
	Rounds     int     `json:"rounds"`
	Fetches    int64   `json:"fetches"`
	Failed     int64   `json:"failed"`
	Bytes      int64   `json:"bytes"`
	Seconds    float64 `json:"seconds"`
	FetchPerS  float64 `json:"fetch_per_s"`
	MBPerS     float64 `json:"mb_per_s"`
	P50ms      int64   `json:"p50_ms"`
	P90ms      int64   `json:"p90_ms"`
	MaxRSSMB   uint64  `json:"max_rss_mb"`
	Goroutines int     `json:"goroutines"`
}

func main() {
	hostsRaw, err := os.ReadFile("hosts.txt")
	if err != nil {
		fmt.Println("khong doc duoc hosts.txt:", err)
		os.Exit(1)
	}
	var hosts []string
	for _, l := range strings.Split(string(hostsRaw), "\n") {
		l = strings.TrimSpace(l)
		if l != "" {
			hosts = append(hosts, l)
		}
	}
	secs := 12.0
	mult := 1
	if len(os.Args) > 1 {
		fmt.Sscanf(os.Args[1], "%f", &secs)
	}
	if len(os.Args) > 2 {
		fmt.Sscanf(os.Args[2], "%d", &mult)
	}
	// nhan ban danh sach -> mo phong nhieu may hon tren cung dan phone
	base := hosts
	for k := 1; k < mult; k++ {
		hosts = append(hosts, base...)
	}

	// Giữ sẵn kết nối tới từng phone — đúng như gateway thật cần
	tr := &http.Transport{
		MaxIdleConns:        512,
		MaxIdleConnsPerHost: 8,
		MaxConnsPerHost:     8,
		IdleConnTimeout:     90 * time.Second,
		DisableCompression:  true,
		DialContext: (&net.Dialer{Timeout: 2 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
	}
	client := &http.Client{Transport: tr, Timeout: 3 * time.Second}

	var fetches, failed, bytes int64
	var mu sync.Mutex
	lat := make([]int64, 0, 8192)
	seen := make(map[string]string, len(hosts))
	var changed int64

	stop := time.Now().Add(time.Duration(secs * float64(time.Second)))
	var wg sync.WaitGroup
	var rounds int64

	// Mỗi phone MỘT goroutine chạy vòng riêng — cách tự nhiên của Go.
	// Node phải tự xếp hàng bằng mapLimit; Go thì để bộ lập lịch lo.
	for _, h := range hosts {
		wg.Add(1)
		go func(host string) {
			defer wg.Done()
			url := "http://" + host + "/snapshot?ext=jpg&compress=0.45&zoom=0.3&t="
			for time.Now().Before(stop) {
				t0 := time.Now()
				resp, err := client.Get(url + fmt.Sprint(time.Now().UnixNano()))
				if err != nil {
					atomic.AddInt64(&failed, 1)
					time.Sleep(300 * time.Millisecond)
					continue
				}
				b, err := io.ReadAll(resp.Body)
				resp.Body.Close()
				if err != nil || len(b) == 0 {
					atomic.AddInt64(&failed, 1)
					continue
				}
				ms := time.Since(t0).Milliseconds()
				sum := fmt.Sprintf("%x", md5.Sum(b))[:8]

				atomic.AddInt64(&fetches, 1)
				atomic.AddInt64(&bytes, int64(len(b)))
				mu.Lock()
				lat = append(lat, ms)
				if seen[host] != sum {
					seen[host] = sum
					changed++
				}
				mu.Unlock()
			}
			atomic.AddInt64(&rounds, 1)
		}(h)
	}

	// theo dõi bộ nhớ đỉnh
	var maxRSS uint64
	done := make(chan struct{})
	go func() {
		var ms runtime.MemStats
		for {
			select {
			case <-done:
				return
			default:
				runtime.ReadMemStats(&ms)
				if ms.Sys > maxRSS {
					maxRSS = ms.Sys
				}
				time.Sleep(150 * time.Millisecond)
			}
		}
	}()

	t0 := time.Now()
	wg.Wait()
	close(done)
	el := time.Since(t0).Seconds()

	sort.Slice(lat, func(i, j int) bool { return lat[i] < lat[j] })
	p := func(f float64) int64 {
		if len(lat) == 0 {
			return 0
		}
		i := int(float64(len(lat)) * f)
		if i >= len(lat) {
			i = len(lat) - 1
		}
		return lat[i]
	}

	out := result{
		Rounds: len(hosts), Fetches: fetches, Failed: failed, Bytes: bytes,
		Seconds: el, FetchPerS: float64(fetches) / el,
		MBPerS:   float64(bytes) / 1024 / 1024 / el,
		P50ms:    p(0.5), P90ms: p(0.9),
		MaxRSSMB: maxRSS / 1024 / 1024, Goroutines: runtime.NumGoroutine(),
	}
	j, _ := json.Marshal(out)
	fmt.Println(string(j))
}
