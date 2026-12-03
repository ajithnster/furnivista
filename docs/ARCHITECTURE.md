# Architecture blueprint: image storage and retrieval for the furniture platform

Status: **agreed target, not yet built.** We implement it in phases (section 13).
Part A is the blueprint as received (code blocks repaired, the cut-off upload function
completed). Part B is the analysis against the current officein / showroomin codebase:
gaps to settle before each phase.

---

# Part A — Blueprint

The recommendation: a tenant-isolated image management system using **Cloudflare R2,
PostgreSQL, FastAPI and the Cloudflare CDN**.

Assumptions:
- 50,000 furniture images initially; average original 3 MB.
- Each furniture shop (tenant) owns its own images; images are mainly for product catalogues.
- Many shops use the same SaaS application; customers browse catalogues in the React frontend.
- A shop must never access another shop's private images.

The key decision: **separate image storage, product metadata and image delivery.**

## 1. Architecture

```
Furniture shop / admin ── uploads product images
        │
React application ── catalogue and upload interface
        │  (API calls)                     │ (direct PUT, presigned)
FastAPI ── auth · tenant checks · product APIs · presigned URLs
        │                                  │
PostgreSQL ── products, image metadata     Cloudflare R2 ── originals and optimized images
                                           │
                     Image processing worker ── thumbnails and WebP, asynchronously
                                           │
                     Cloudflare CDN ── caches and delivers published images to customers
```

Principles:
1. Upload images directly from React to R2, not through FastAPI.
2. Keep originals separate from optimized images.
3. Store image keys and metadata in PostgreSQL.
4. Generate thumbnails asynchronously.
5. Check tenant authorization on every API operation.
6. Serve public catalogue images through the CDN; keep admin and unpublished images private.

## 2. Storage capacity and variants

50,000 originals ≈ 150 GB.

| Variant   | Dimensions          | Target size |
|-----------|---------------------|-------------|
| Original  | original resolution | 3 MB        |
| Large     | 1600 px max         | 300–600 KB  |
| Medium    | 800 px max          | 100–250 KB  |
| Thumbnail | 300 px max          | 20–60 KB    |

Targets, not guarantees. Keep all four. Use: listing → thumbnail; product page → medium;
zoom → large; original → download / future processing.

## 3. R2 bucket design

Shared buckets with tenant prefixes, not one bucket per shop. (The blueprint first proposes one
bucket, then refines it to **two buckets by access class**, section 6. Two buckets is the decision.)

Key layout (same in both buckets):

```
tenants/{tenant_id}/products/{product_id}/
    original/{image_id}.jpg
    large/{image_id}.webp
    medium/{image_id}.webp
    thumbnail/{image_id}.webp
staging/            # temporary uploads awaiting validation and processing
```

UUIDs only, never product names or customer filenames.

| Setting         | Recommendation                              |
|-----------------|---------------------------------------------|
| Default access  | Private                                     |
| Upload          | Presigned PUT                               |
| Public delivery | Custom domain (published images only)       |
| Internal access | Presigned GET                               |
| Versioning      | Immutable keys (new image id per change)    |
| Backup          | Separate backup policy                      |

R2: unlimited objects per bucket; 5 GiB single-part upload limit.
**Prefixes are organisation, not a security boundary:** FastAPI must check the user's tenant
before issuing upload URLs or image URLs, or allowing deletion.

## 4. PostgreSQL schema

```sql
CREATE TABLE tenants (
    id         UUID PRIMARY KEY,
    name       VARCHAR(200) NOT NULL,
    status     VARCHAR(20) DEFAULT 'active',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE products (
    id               UUID PRIMARY KEY,
    tenant_id        UUID NOT NULL REFERENCES tenants(id),
    name             VARCHAR(255) NOT NULL,
    description      TEXT,
    category         VARCHAR(100),
    sku              VARCHAR(100),
    price            NUMERIC(12,2),
    status           VARCHAR(20) DEFAULT 'draft',
    primary_image_id UUID,
    created_at       TIMESTAMPTZ DEFAULT NOW(),
    updated_at       TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT uq_product_tenant UNIQUE (tenant_id, id)
);
CREATE INDEX idx_products_tenant          ON products(tenant_id);
CREATE INDEX idx_products_tenant_category ON products(tenant_id, category);

CREATE TABLE product_images (
    id                UUID PRIMARY KEY,
    tenant_id         UUID NOT NULL REFERENCES tenants(id),
    product_id        UUID NOT NULL,
    original_key      TEXT NOT NULL,
    large_key         TEXT,
    medium_key        TEXT,
    thumbnail_key     TEXT,
    original_filename VARCHAR(255),
    content_type      VARCHAR(100),
    original_size     BIGINT,
    width             INTEGER,
    height            INTEGER,
    is_primary        BOOLEAN DEFAULT FALSE,
    processing_status VARCHAR(30) DEFAULT 'pending',
    created_at        TIMESTAMPTZ DEFAULT NOW(),
    -- the composite key stops an image being attached to another tenant's product
    CONSTRAINT fk_image_tenant_product FOREIGN KEY (tenant_id, product_id)
        REFERENCES products(tenant_id, id)
);
CREATE INDEX idx_images_product ON product_images(tenant_id, product_id);
CREATE INDEX idx_images_status  ON product_images(processing_status);

CREATE TABLE image_processing_jobs (
    id            UUID PRIMARY KEY,
    image_id      UUID NOT NULL REFERENCES product_images(id),
    status        VARCHAR(30) DEFAULT 'pending',
    attempts      INTEGER DEFAULT 0,
    error_message TEXT,
    created_at    TIMESTAMPTZ DEFAULT NOW(),
    completed_at  TIMESTAMPTZ
);
```

Also for production: a partial unique index for one primary image per product; unique
constraints on object keys; a CHECK constraint on processing statuses.

## 5. Upload API (three steps)

1. `POST /api/v1/products/{product_id}/images/upload-init`: authenticate, check tenant
   ownership, create a pending image row, return a presigned PUT URL.
2. `PUT {presigned_url}`: the browser uploads directly to R2.
3. `POST /api/v1/images/{image_id}/complete`: verify the object, enqueue processing.

Dependencies: `fastapi uvicorn boto3 sqlalchemy psycopg2-binary pillow python-multipart`.
Configuration (server only; **never expose R2 credentials to React**): `R2_ACCOUNT_ID`,
`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `DATABASE_URL`.

```python
import os
import boto3
from botocore.config import Config

r2 = boto3.client(
    "s3",
    endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
    aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
    aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
    region_name="auto",
    config=Config(signature_version="s3v4"),
)
BUCKET = os.environ["R2_BUCKET"]
```

```python
from uuid import uuid4
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, UUID4

router = APIRouter()
ALLOWED = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
MAX_UPLOAD = 10 * 1024 * 1024          # application policy, not an R2 limit

class UploadRequest(BaseModel):
    filename: str
    content_type: str
    size: int

@router.post("/products/{product_id}/images/upload-init")
def initiate_upload(product_id: UUID4, request: UploadRequest, user=Depends(get_current_user)):
    product = get_product(product_id=product_id, tenant_id=user.tenant_id)   # always tenant-scoped
    if not product:
        raise HTTPException(404, "Product not found")
    if request.content_type not in ALLOWED:
        raise HTTPException(400, "Unsupported image type")
    if not 0 < request.size <= MAX_UPLOAD:
        raise HTTPException(400, "Image too large")
    # --- the pasted blueprint stops above; completed below ---
    image_id = uuid4()
    key = (f"tenants/{user.tenant_id}/products/{product_id}/"
           f"original/{image_id}.{ALLOWED[request.content_type]}")
    create_pending_image(image_id=image_id, tenant_id=user.tenant_id, product_id=product_id,
                         original_key=key, original_filename=request.filename[:255],
                         content_type=request.content_type, expected_size=request.size)
    upload_url = r2.generate_presigned_url(
        "put_object",
        Params={"Bucket": BUCKET, "Key": key, "ContentType": request.content_type},
        ExpiresIn=600,
    )
    return {"image_id": str(image_id), "upload_url": upload_url}
```

`get_current_user`, `get_product`, `create_pending_image` are ours to write (auth + SQLAlchemy).
A presigned URL is not proof a valid image arrived: check size and file signature afterwards.
R2 CORS must allow PUT with `Content-Type` from our frontend origin.

```js
async function uploadFurnitureImage(productId, file) {
  const init = await api.post(`/api/v1/products/${productId}/images/upload-init`,
    { filename: file.name, content_type: file.type, size: file.size });
  const { image_id, upload_url } = init.data;
  const upload = await fetch(upload_url, { method: "PUT", headers: { "Content-Type": file.type }, body: file });
  if (!upload.ok) throw new Error("Image upload failed");
  await api.post(`/api/v1/images/${image_id}/complete`);
  return image_id;
}
```

```python
@router.post("/images/{image_id}/complete")
def complete_upload(image_id: UUID4, user=Depends(get_current_user)):
    image = get_image(image_id=image_id, tenant_id=user.tenant_id)
    if not image:
        raise HTTPException(404, "Image not found")
    try:
        head = r2.head_object(Bucket=BUCKET, Key=image.original_key)
    except Exception:
        raise HTTPException(400, "Uploaded object not found")
    if head["ContentLength"] != image.expected_size:
        raise HTTPException(400, "Uploaded size mismatch")
    if head["ContentLength"] > MAX_UPLOAD:
        raise HTTPException(400, "Image too large")
    mark_image_uploaded(image_id)
    enqueue_image_processing(image_id)
    return {"image_id": str(image_id), "status": "processing"}
```

The worker must still decode and validate the file; the declared Content-Type proves nothing.

## 6. Image processing

Never in the upload request. FastAPI for APIs, **Redis + Celery** for jobs, **Pillow** for
resizing. Flow: original in private R2 → worker downloads → validates real format, size,
dimensions → makes large / medium / thumbnail → saves to private R2 → updates PostgreSQL →
copies variants to the public bucket **only when the product is published** → marks ready.

**Two buckets:**

| Bucket                        | Access                        | Contents                                         |
|-------------------------------|-------------------------------|--------------------------------------------------|
| `medharank-furniture-private` | Private                       | Originals, staging, unpublished, private variants |
| `medharank-furniture-public`  | Public via custom domain      | Published thumbnail / medium / large             |

A custom domain makes the whole bucket public, so drafts and originals must never be in it.

```python
from io import BytesIO
from PIL import Image, ImageOps

def generate_variant(source, max_dimension, quality=82):
    image = Image.open(source)
    if image.format not in ("JPEG", "PNG", "WEBP"):
        raise ValueError("Unsupported image format")
    image = ImageOps.exif_transpose(image)          # honour EXIF orientation
    image = image.convert("RGB")
    image.thumbnail((max_dimension, max_dimension), Image.Resampling.LANCZOS)
    output = BytesIO()
    image.save(output, format="WEBP", quality=quality, method=6)
    output.seek(0)
    return output

large = generate_variant(source, 1600, 85)
medium = generate_variant(source, 800, 82)
thumbnail = generate_variant(source, 300, 78)
```

Set `Image.MAX_IMAGE_PIXELS`, resource limits and a maximum decoded pixel count (decompression
bombs). Jobs must be idempotent, with an outbox or other durable job record, so a crashed worker
never leaves an image stuck in `processing`.

## 7. Retrieval API

The catalogue API returns image URLs inline (no per-image API call); browsers load them straight
from the CDN.

```python
@router.get("/products")
def list_products(category: str | None = None, limit: int = 30, offset: int = 0,
                  user=Depends(get_current_user)):
    products = get_products(tenant_id=user.tenant_id, category=category,
                            limit=min(limit, 100), offset=offset)   # published + ready images only
    return {
        "items": [{
            "id": str(p.id), "name": p.name, "price": p.price, "category": p.category,
            "image": {"thumbnail": p.thumbnail_url, "medium": p.medium_url, "large": p.large_url},
        } for p in products],
        "limit": limit, "offset": offset,
    }
```

Image URLs look like
`https://images.medharank.com/tenants/{tenant}/products/{product}/medium/{image}.webp`.

```jsx
<img src={p.image.thumbnail}
     srcSet={`${p.image.thumbnail} 300w, ${p.image.medium} 800w, ${p.image.large} 1600w`}
     sizes="(max-width: 600px) 50vw, 300px" alt={p.name} loading="lazy" decoding="async" />
```

Private / unpublished images: short-lived presigned GET URLs from an authenticated API.

## 8. CDN and caching

`images.medharank.com` → public bucket (not `r2.dev`, which is not for production).
`Cache-Control: public, max-age=31536000, immutable`; WebP; lazy loading. A changed image gets a
**new image UUID**: never overwrite a key, so no stale caches.

## 9. Cost (50,000 images)

| Type      | Avg size | Total  |
|-----------|----------|--------|
| Original  | 3 MB     | 150 GB |
| Large     | 400 KB   | 20 GB  |
| Medium    | 180 KB   | 9 GB   |
| Thumbnail | 40 KB    | 2 GB   |
| **Total** |          | **181 GB** |

R2 Standard: $0.015/GB-month, 10 GB free, free egress → **≈ $2.57/month** storage.
Class A (writes): 1 M/month free (initial load ≈ 200,000 writes). Class B (reads): 10 M/month
free; CDN misses cost reads. Storage is not the cost driver: hosting, processing and traffic are.

## 10. Initial deployment and operations

React (existing hosting) · FastAPI 1–2 instances · managed PostgreSQL · one Redis · 1–2 Celery
workers · two R2 buckets · Cloudflare CDN.

Paginate (30–50 per page); index tenant_id / product_id / category; keep processing out of the
API process; track failures and retries; per-tenant storage quotas, image counts, upload limits;
soft delete with delayed physical deletion; per-tenant storage monitoring; back up PostgreSQL
separately from R2; lifecycle rule for abandoned staging uploads.

## 11. Stack

React · FastAPI · PostgreSQL · Cloudflare R2 (two buckets, tenant prefixes) · Cloudflare CDN ·
Pillow · Celery · Redis · WebP · REST. Direct browser→R2 upload; asynchronous processing; CDN for
published images; PostgreSQL holds all product/image relationships.

## 12. Future: three asset categories

| Category         | Contents                                       |
|------------------|------------------------------------------------|
| Product assets   | Furniture originals and catalogue variants     |
| Customer assets  | Uploaded room photographs                      |
| Generated assets | AI room transformations and visualisations     |

Customer and generated assets get their own privacy, retention and access policies, and never go
in the public catalogue bucket. Put all storage behind one **`ImageStorageService`** in FastAPI so
the provider can change without touching catalogue logic or React.

---

# Part B — Analysis against the current codebase (2026-12-03)

## Where we are today

| Concern        | Today                                                                                     | Blueprint                         |
|----------------|-------------------------------------------------------------------------------------------|-----------------------------------|
| Tenants        | None. Shops are hard-coded sources (Verona via Shopify cache, Rockworth via WordPress scrape) | `tenants` table, tenant on every row |
| Product data   | `catalog.json` + `products.json` built by `pipeline/` and copied to `/var/www/...`         | PostgreSQL `products`             |
| Images         | Scraped/downloaded into `cache/` and `out/`, cut-outs made locally (BiRefNet), served by nginx as static files | R2 private + public, CDN variants |
| API            | One stdlib `http.server` process (`server/clear_room.py`): clear-room, blend, render, plan-import, quotes, handoff | FastAPI                           |
| State          | Files: `usage.json`, `QUOTES_DIR`, handoff sessions                                         | PostgreSQL (+ Redis)              |
| Hosting        | Single server (medharank.com), nginx, systemd units in `server/`                          | Same server can host API + workers |
| Auth           | None for shops; quotes admin page only                                                    | Authenticated shop users          |
| 3D assets      | GLB models + textures bundled in openPlan3D `static/models`; per-item colours in project JSON | Not covered                       |

So this is not a migration of an image store; it is the first **multi-tenant backend**. The image
pipeline is the first slice of it.

## Gaps and decisions to settle

1. **Authentication and users are undefined.** Every endpoint depends on `get_current_user` with a
   `tenant_id`, but nothing says how shop staff sign up, log in, or are invited, or whether a user
   can belong to several shops. Needed before Phase 1 (a `users` table and `tenant_memberships`,
   or an external identity provider).
2. **Public catalogue browsing is missing.** `GET /products` requires a logged-in user, but end
   customers browsing a shop are not tenant users. We need a public endpoint resolving the tenant
   from a shop slug or domain (`/api/v1/shops/{slug}/products`), returning published products only.
3. **One bucket vs two.** Section 3 says one bucket, section 6 says two. We take **two**; the
   bucket config table in section 3 applies to the private bucket.
4. **Schema gaps.** `complete_upload` uses `expected_size`, which the table lacks; add it. Also
   `primary_image_id` on products and `is_primary` on images are two sources of truth: keep one
   (prefer `is_primary` + partial unique index). `primary_image_id` has no FK. Add `updated_at`
   and `deleted_at` (soft delete) to images. Statuses need a defined set
   (`pending → uploaded → processing → ready | failed`).
5. **Unpublish/delete versus one-year immutable caching.** When a product is unpublished or an
   image deleted, the public copies must be deleted **and the CDN purged by URL**, or they stay
   public for up to a year. The blueprint covers publishing but not this.
6. **Presigned PUT cannot cap the size.** The limit is only checked at `/complete`; oversized or
   abandoned uploads sit in R2 until the staging lifecycle rule removes them. Uploads should go to
   `staging/` and be moved to `tenants/...` by the worker after validation (the blueprint lists
   `staging/` but the code writes straight to the final key).
7. **Celery + Redis may be more than we need at first.** At 50,000 images, a PostgreSQL job table
   polled with `SELECT … FOR UPDATE SKIP LOCKED` gives durable, idempotent jobs with no new
   service, and already *is* the outbox the blueprint asks for. Option: start there, add
   Celery/Redis when throughput needs it. To decide in Phase 2.
8. **Coexistence with the current API.** `clear_room.py` keeps running. FastAPI goes alongside it
   under a new nginx path (`/api/v1/`); existing endpoints move over later, one at a time.
9. **Seeding.** The first tenants are the shops we already carry (Verona, Rockworth). A one-off
   import from `catalog.json` + `cache/` into PostgreSQL + R2 doubles as the bulk-upload test of
   Phase 4. The room composer's cut-outs (transparent PNGs) need a variant of their own: WebP with
   alpha (`convert("RGBA")`), not the RGB conversion in `generate_variant`.
10. **3D models belong in product assets.** GLB models, their textures and the per-part colours
    (`partColors`) are product assets too; plan an `asset_kind` (`image | model_glb | texture`) or
    a `product_models` table rather than a second storage system later.
11. **Customer assets are already flowing.** Room photos go to the AI endpoints today, and quotes
    hold contact details. Section 12's separation (private bucket prefix, retention period,
    deletion on request) should be applied when those features move to the new backend, not later.
12. **Secrets.** R2 keys and `DATABASE_URL` belong in a root-owned `EnvironmentFile`
    (as `/etc/showroom-api.env` is today), never in the repo or frontend.

## Phases

| Phase | Scope | Exit criteria |
|-------|-------|---------------|
| 0 — Decisions | Auth model (gap 1), public catalogue routing (2), job queue choice (7), domain `images.medharank.com`, managed vs self-hosted PostgreSQL | Choices written into this file |
| 1 — Core storage | Two R2 buckets + CORS; FastAPI service + systemd unit + nginx path; schema with fixes from gap 4; presigned upload to `staging/`; `ImageStorageService` | Upload → `uploaded` row, tenant-isolation tests pass |
| 2 — Processing | Worker (queue per Phase 0), validation + pixel limits, three variants (+ alpha variant for cut-outs), retries, publish/unpublish with CDN purge (gap 5) | Image reaches `ready`; unpublish removes public copy |
| 3 — Catalogue | Tenant-scoped admin API, public shop catalogue API, React `srcSet` components, CDN cache headers | Room composer / House plan can read products from the API |
| 4 — Production | Quotas, monitoring, backups, seed import of current shops (gap 9) as the bulk test, load timing | Current catalogue served from R2/CDN; old static path retired |
| Later | 3D models as product assets (gap 10); customer/generated assets (gap 11) | — |
