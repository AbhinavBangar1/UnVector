# Connector Setup Guide

This guide explains where to obtain credentials for each data source supported by UnVector and which permissions/scopes are required.

---

## 1. Supabase / PostgreSQL (`POSTGRES`)
- **Where to get it**: Target Supabase project → **Connect** → **Connection String**.
- **Important for Render / IPv4 hosts**: Select **Session pooler** (IPv4, `aws-0-<region>.pooler.supabase.com:5432`) instead of **Direct connection** (`db.<ref>.supabase.co`, which is IPv6-only and fails with `ENETUNREACH` on Render).
- **Drawer fields**:
  - **Connection String** (encrypted): `postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres`

---

## 2. Supabase Storage Bucket (`SUPABASE_STORAGE`)
- **Where to get it**: Target Supabase project → **Project Settings → API**.
- **Drawer fields**:
  - **Supabase Project URL**: `https://<project-ref>.supabase.co`
  - **Bucket Name**: e.g. `unvector-attachments`
  - **Service Role Key** (encrypted): `eyJ...` or `sb_secret_...` (required to list/delete objects in private buckets)

---

## 3. Upstash Vector (`UPSTASH_VECTOR`)
- **Where to get it**: Upstash Console → **Vector** → select your index → **Connect**.
- **Drawer fields**:
  - **Vector REST URL**: `https://<index-id>.upstash.io`
  - **REST Token** (encrypted): Full-access REST token (not the read-only token, since UnVector deletes/upserts vectors during erasure)

---

## 4. HubSpot CRM (`HUBSPOT_CRM`)
- **Where to get it**: HubSpot → **Settings → Integrations → Private Apps** (or **Service Keys** on newer accounts).
- **Required scopes**: `crm.objects.contacts.read`, `crm.objects.contacts.write`
- **Drawer fields**:
  - **Private App Access Token** (encrypted): `pat-na1-...`

---

## 5. Stripe (`STRIPE`)
- **Where to get it**: Stripe Dashboard → **Developers → API keys**.
- **Required permissions**: Customers read & write (`sk_test_...` for test mode, or a Restricted Key `rk_...` with Customers write).
- **Drawer fields**:
  - **Secret / Restricted API Key** (encrypted): `sk_test_...`

---

## 6. PostHog (`POSTHOG`)
- **Where to get it**: PostHog → **Settings → Personal API Keys** (do **not** use the `phc_...` project ingest key — person lookup & deletion require a **Personal API Key** `phx_...`).
- **Required scopes**: `person:read`, `person:write` (or `project:read` + `person:write`).
- **Drawer fields**:
  - **PostHog Host URL**: `https://us.posthog.com` (US) or `https://eu.posthog.com` (EU)
  - **Project ID**: Numeric project ID from **Project Settings** (or `@current`)
  - **Personal API Key** (encrypted): `phx_...`

---

## 7. Cloudflare R2 (`R2_LOGS`) & Amazon S3 (`AWS_S3`)
- **Cloudflare R2**: Cloudflare Dashboard → **R2 Object Storage → Manage R2 API Tokens** (Object Read & Write).
  - **R2 S3 Endpoint URL**: `https://<account-id>.r2.cloudflarestorage.com`
  - **Bucket Name**, **Region**: `auto`, **Access Key ID**, **Secret Access Key**.
- **Amazon S3**: AWS IAM user/role with `s3:ListBucket`, `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on the target bucket.
  - **Custom S3 Endpoint**: Leave blank for standard AWS S3.
  - **Bucket Name**, **Region** (e.g. `us-east-1`), **Access Key ID**, **Secret Access Key**.
