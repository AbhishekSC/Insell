import http from "k6/http";
import { check, sleep, group } from "k6";
import { Rate, Trend, Counter } from "k6/metrics";

// ─── Custom metrics ────────────────────────────────────────────────
const errorRate = new Rate("errors");
const feedLatency = new Trend("feed_latency", true);
const searchLatency = new Trend("search_latency", true);
const detailLatency = new Trend("detail_latency", true);
const authLatency = new Trend("auth_latency", true);
const publicLatency = new Trend("public_latency", true);
const reqCount = new Counter("total_requests");

// ─── Config ────────────────────────────────────────────────────────
const BASE_URL = __ENV.BASE_URL || "http://localhost:5001/api/v1";

// Test user credentials — set via env or use defaults
const TEST_EMAIL = __ENV.TEST_EMAIL || "";
const TEST_PASSWORD = __ENV.TEST_PASSWORD || "";

// By default the server rate-limits at 300 req/min/IP. When all k6
// VUs run from localhost they share one IP and hit that ceiling fast.
// Set SKIP_RATE_LIMIT=true if you've temporarily raised / disabled
// the limit for a realistic capacity test; otherwise the test stays
// within the 300/min budget so we measure actual latencies, not 429s.
const SKIP_RATE_LIMIT = (__ENV.SKIP_RATE_LIMIT || "false") === "true";

// ─── Load stages ───────────────────────────────────────────────────
export const options = SKIP_RATE_LIMIT
  ? {
      // Full stress test — requires rate limit raised/disabled
      stages: [
        { duration: "30s", target: 10 },
        { duration: "1m", target: 25 },
        { duration: "1m", target: 50 },
        { duration: "1m", target: 100 },
        { duration: "1m", target: 50 },
        { duration: "30s", target: 0 },
      ],
      thresholds: {
        http_req_duration: ["p(95)<2000"],
        errors: ["rate<0.1"],
        feed_latency: ["p(95)<3000"],
        search_latency: ["p(95)<2000"],
        detail_latency: ["p(95)<2000"],
      },
    }
  : {
      // Rate-limit-safe mode: 5 VUs × ~1 req/s = ~300 req/min
      stages: [
        { duration: "30s", target: 3 },
        { duration: "2m", target: 5 },
        { duration: "1m", target: 5 },
        { duration: "30s", target: 0 },
      ],
      thresholds: {
        http_req_duration: ["p(95)<2000"],
        errors: ["rate<0.05"],
        feed_latency: ["p(95)<3000"],
        search_latency: ["p(95)<2000"],
        detail_latency: ["p(95)<2000"],
      },
    };

// ─── Setup: login once to get auth token ───────────────────────────
export function setup() {
  const result = { token: null, postId: null };

  if (TEST_EMAIL && TEST_PASSWORD) {
    const loginRes = http.post(
      `${BASE_URL}/auth/login`,
      JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD }),
      { headers: { "Content-Type": "application/json" } }
    );

    if (loginRes.status === 200) {
      const body = JSON.parse(loginRes.body);
      result.token = body.token || body.data?.token || body.data?.accessToken;
      console.log(`✓ Auth setup: logged in as ${TEST_EMAIL}`);
    } else {
      console.warn(`✗ Auth setup failed (${loginRes.status}) — running public-only tests`);
    }
  } else {
    console.log("ℹ No TEST_EMAIL/TEST_PASSWORD — running public-only tests");
    console.log("  Set them to test authenticated endpoints:");
    console.log("  k6 run -e TEST_EMAIL=you@email.com -e TEST_PASSWORD=pass tests/load-test.js");
  }

  // Grab a post ID from public feed for detail endpoint tests
  const feedRes = http.get(`${BASE_URL}/public/feed?limit=5`);
  if (feedRes.status === 200) {
    try {
      const data = JSON.parse(feedRes.body);
      const posts = data.data?.posts || data.data || data.posts || [];
      if (posts.length > 0) {
        result.postId = posts[0]._id || posts[0].id;
        console.log(`✓ Sample post ID: ${result.postId}`);
      }
    } catch (_) {}
  }

  return result;
}

// ─── Helpers ───────────────────────────────────────────────────────
function authHeaders(token) {
  const h = { "Content-Type": "application/json" };
  if (token) h["Authorization"] = `Bearer ${token}`;
  return h;
}

function trackResponse(res, metricTrend) {
  reqCount.add(1);
  const ok = res.status >= 200 && res.status < 400;
  errorRate.add(!ok);
  if (metricTrend) metricTrend.add(res.timings.duration);
  return ok;
}

// ─── Scenarios ─────────────────────────────────────────────────────
const SEARCH_TERMS = ["2bhk", "apartment", "flat", "pg", "villa", "rent", "mumbai", "bangalore", "hostel", "3bhk"];
const DISTRICTS = ["Mumbai", "Bangalore Urban", "Delhi", "Pune", "Hyderabad", "Chennai"];

export default function (data) {
  const headers = { headers: authHeaders(data.token) };
  const publicHeaders = { headers: { "Content-Type": "application/json" } };

  // ── Public endpoints (no auth needed) ──────────────────────────
  group("Public Feed", () => {
    const res = http.get(`${BASE_URL}/public/feed?limit=10`, publicHeaders);
    check(res, { "public feed 2xx": (r) => r.status < 400 });
    trackResponse(res, publicLatency);
  });

  group("Search", () => {
    const q = SEARCH_TERMS[Math.floor(Math.random() * SEARCH_TERMS.length)];
    const res = http.get(`${BASE_URL}/search/natural?q=${encodeURIComponent(q)}&limit=10`, publicHeaders);
    check(res, { "search 2xx": (r) => r.status < 400 });
    trackResponse(res, searchLatency);
  });

  group("Search Suggestions", () => {
    const q = SEARCH_TERMS[Math.floor(Math.random() * SEARCH_TERMS.length)].slice(0, 3);
    const res = http.get(`${BASE_URL}/search/suggestions?q=${encodeURIComponent(q)}`, publicHeaders);
    check(res, { "suggestions 2xx": (r) => r.status < 400 });
    trackResponse(res, searchLatency);
  });

  group("Neighbourhood Safety", () => {
    const district = DISTRICTS[Math.floor(Math.random() * DISTRICTS.length)];
    const res = http.get(`${BASE_URL}/neighbourhood-safety/district?district=${encodeURIComponent(district)}`, publicHeaders);
    check(res, { "safety 2xx": (r) => r.status < 400 });
    trackResponse(res, publicLatency);
  });

  group("News Feed", () => {
    const res = http.get(`${BASE_URL}/news/trending`, publicHeaders);
    check(res, { "news 2xx": (r) => r.status < 400 });
    trackResponse(res, publicLatency);
  });

  // ── Property Detail (if we have a sample post) ─────────────────
  if (data.postId) {
    group("Public Listing Detail", () => {
      const res = http.get(`${BASE_URL}/public/listings/${data.postId}`, publicHeaders);
      check(res, { "listing detail 2xx": (r) => r.status < 400 });
      trackResponse(res, detailLatency);
    });
  }

  // ── Authenticated endpoints ────────────────────────────────────
  if (data.token) {
    group("Auth: Property Feed", () => {
      const res = http.get(`${BASE_URL}/posts?limit=10&page=1`, headers);
      check(res, { "feed 2xx": (r) => r.status < 400 });
      trackResponse(res, feedLatency);
    });

    group("Auth: Personalization Recs", () => {
      const res = http.get(`${BASE_URL}/personalization/recommendations?limit=10`, headers);
      check(res, { "recs 2xx": (r) => r.status < 400 });
      trackResponse(res, feedLatency);
    });

    group("Auth: Trending Near You", () => {
      const res = http.get(`${BASE_URL}/personalization/trending-near-you?limit=10`, headers);
      check(res, { "trending 2xx": (r) => r.status < 400 });
      trackResponse(res, feedLatency);
    });

    group("Auth: Trending Locations", () => {
      const res = http.get(`${BASE_URL}/personalization/trending-locations`, headers);
      check(res, { "trending-loc 2xx": (r) => r.status < 400 });
      trackResponse(res, publicLatency);
    });

    if (data.postId) {
      group("Auth: Property Detail", () => {
        const res = http.get(`${BASE_URL}/posts/${data.postId}`, headers);
        check(res, { "detail 2xx": (r) => r.status < 400 });
        trackResponse(res, detailLatency);
      });

      group("Auth: Similar Properties", () => {
        const res = http.get(`${BASE_URL}/posts/${data.postId}/similar`, headers);
        check(res, { "similar 2xx": (r) => r.status < 400 });
        trackResponse(res, detailLatency);
      });

      group("Auth: Price Insight", () => {
        const res = http.get(`${BASE_URL}/posts/${data.postId}/price-insight`, headers);
        check(res, { "price-insight 2xx": (r) => r.status < 400 });
        trackResponse(res, detailLatency);
      });
    }

    group("Auth: My Posts", () => {
      const res = http.get(`${BASE_URL}/posts/me`, headers);
      check(res, { "my-posts 2xx": (r) => r.status < 400 });
      trackResponse(res, feedLatency);
    });

    group("Auth: Notifications", () => {
      const res = http.get(`${BASE_URL}/notifications?limit=10`, headers);
      check(res, { "notifications 2xx": (r) => r.status < 400 });
      trackResponse(res, publicLatency);
    });
  }

  sleep(Math.random() * 2 + 0.5); // 0.5–2.5s think time between iterations
}

// ─── Teardown: print summary ───────────────────────────────────────
export function teardown(data) {
  console.log("\n━━━ Load Test Complete ━━━");
  console.log(`Auth tested: ${data.token ? "Yes" : "No (public only)"}`);
  console.log("Check the k6 summary above for:");
  console.log("  • http_req_duration p(95) — overall latency");
  console.log("  • feed_latency p(95) — feed endpoint specifically");
  console.log("  • errors rate — % of failed requests");
  console.log("  • http_reqs — total requests/sec throughput");
}
