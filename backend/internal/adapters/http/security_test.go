package httpadapter

import (
	"net/http/httptest"
	"net/netip"
	"strconv"
	"testing"
	"testing/quick"
)

func TestNativeBearerAuthRequiresExplicitNonBrowserRequest(t *testing.T) {
	headers := []string{"Origin", "Cookie", "Sec-Fetch-Site", "Sec-Fetch-Mode"}
	for mask := 0; mask < 1<<(len(headers)+2); mask++ {
		path := "/api/login"
		if mask&1 != 0 {
			path = "/api/v1/login"
		}
		req := httptest.NewRequest("POST", path, nil)
		if mask&2 != 0 {
			req.Header.Set("X-LMS-Auth", "bearer")
		}
		for i, key := range headers {
			if mask&(4<<i) != 0 {
				req.Header.Set(key, "example")
			}
		}
		if nativeAuth(req) != (mask == 3) {
			t.Fatalf("unexpected native auth for mask %06b", mask)
		}
	}
}

func TestStaffPageBounds(t *testing.T) {
	check := func(raw int16) bool {
		n := int64(raw)
		req := httptest.NewRequest("GET", "/staff?usersPage="+strconv.FormatInt(n, 10), nil)
		got, err := queryNumber(req, "usersPage", 0, 10000, 0)
		if n < 0 || n > 10000 {
			return err != nil
		}
		return err == nil && got == n
	}
	for _, n := range []int16{-1, 0, 1, 9999, 10000, 10001} {
		if !check(n) {
			t.Fatal(n)
		}
	}
	if err := quick.Check(check, nil); err != nil {
		t.Fatal(err)
	}
}

func TestClientIPTrustsOnlyConfiguredProxyChain(t *testing.T) {
	a := &api{Dependencies: Dependencies{TrustedProxies: []netip.Prefix{netip.MustParsePrefix("192.0.2.0/24")}}}
	req := httptest.NewRequest("POST", "/api/login", nil)
	req.Header.Set("X-Forwarded-For", "198.51.100.5, 203.0.113.9, 192.0.2.8")
	req.RemoteAddr = "203.0.113.3:12345"
	if got := a.clientIP(req); got != "203.0.113.3" {
		t.Fatalf("untrusted client supplied a proxy header: %s", got)
	}
	req.RemoteAddr = "192.0.2.9:12345"
	if got := a.clientIP(req); got != "203.0.113.9" {
		t.Fatalf("expected nearest untrusted peer, got %s", got)
	}
}

func TestEventStreamCapacityIsReleased(t *testing.T) {
	var slots streamSlots
	var releases []func()
	for range 4 {
		release, ok := slots.acquire("student")
		if !ok {
			t.Fatal("stream was rejected below per-account limit")
		}
		releases = append(releases, release)
	}
	if _, ok := slots.acquire("student"); ok {
		t.Fatal("per-account stream cap exceeded")
	}
	releases[0]()
	release, ok := slots.acquire("student")
	if !ok {
		t.Fatal("closing a stream must release its slot")
	}
	release()
	for _, closeStream := range releases[1:] {
		closeStream()
	}
	if slots.total != 0 || len(slots.users) != 0 {
		t.Fatal("closed streams left capacity allocated")
	}
}
