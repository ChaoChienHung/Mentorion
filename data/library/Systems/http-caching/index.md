---
id: demo.http_caching
title: HTTP Caching & Multi-Tier Invalidation
tags:
  - system-design
  - web-and-networking
summary: Combining freshness lifetimes, conditional ETag validation, and isolation rules across browser, CDN, and origin caches.
review: fresh
---

# HTTP Caching & Multi-Tier Invalidation

## 1. Freshness Lifetimes & Conditional Revalidation

`Cache-Control: max-age=60` defines a 60-second freshness window during which the browser or edge cache serves the stored response without contacting the origin.

Once stale (`age > 60s`), the cache issues a conditional request carrying `If-None-Match` with the cached `ETag`:

- If unchanged, the origin replies **`304 Not Modified`** with empty body and refreshed freshness headers.
- If modified, the origin returns `200 OK` with the new payload and updated `ETag`.

## 2. `stale-while-revalidate` vs. `immutable`

- **`immutable`**: tells caches a versioned asset (typically identified by a content hash in its filename) will never change within its `max-age`, skipping conditional revalidation even on manual reloads.
- **`stale-while-revalidate`**: allows serving an expired response immediately for low latency while refreshing the cache asynchronously in the background.
- Mutable entrypoints such as `index.html` must avoid long `immutable` lifetimes so clients do not keep pointing at deleted hashed script chunks after deployment.

## 3. Multi-Tier Personalized Caching Safety

Across browser, CDN edge, and origin read-through caches:

- Never cache user-private responses in shared CDN tiers; mark them `Cache-Control: private` or `no-store`.
- When caching tenant- or header-scoped variants, declare explicit `Vary` headers (or normalized cache keys) to prevent cross-user cache poisoning.
- Pair short TTLs or surrogate-key invalidation with single-flight / request coalescing to guard the origin database against cache stampedes.
