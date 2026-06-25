# News Pulse

News Pulse ingests live RSS articles, extracts article text, groups related stories into topic clusters, and displays those clusters as a visual timeline.

## Stack

- Python: RSS ingestion, article extraction, keyword clustering
- Supabase Postgres: shared hosted database
- Node.js / Express: REST API and ingest trigger
- Next.js / React: timeline visualization and cluster explorer

## Feeds Used

The default feeds are configured in `pipeline/main.py` and can be overridden with `FEED_URLS`.

- BBC News: `http://feeds.bbci.co.uk/news/rss.xml`
- NPR: `https://feeds.npr.org/1001/rss.xml`
- Al Jazeera: `https://www.aljazeera.com/xml/rss/all.xml`

## Supabase Setup

1. Create a Supabase project.
2. Open the SQL editor.
3. Run `supabase/schema.sql`.
4. Copy your project URL and service role key into `.env`.

The service role key is required because the ingestion pipeline writes directly to the database. It must only be used server-side and must never be exposed to the browser.

## Environment

Copy `.env.example` to `.env` at the repository root and fill in the Supabase values. The API loads this file automatically. The frontend uses `NEXT_PUBLIC_API_BASE_URL`; for local development the built-in fallback is `http://localhost:4000`, and for deployment it should be configured on the frontend host.

```bash
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
FEED_URLS=http://feeds.bbci.co.uk/news/rss.xml,https://feeds.npr.org/1001/rss.xml,https://www.aljazeera.com/xml/rss/all.xml
CLUSTER_MIN_SHARED_WORDS=4
PORT=4000
PYTHON_COMMAND=python
PIPELINE_ENTRYPOINT=../../pipeline/main.py
NEXT_PUBLIC_API_BASE_URL=http://localhost:4000
```

## Local Development

Install Node dependencies:

```bash
npm run install:all
```

Install Python dependencies:

```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r pipeline/requirements.txt
```

Run ingestion once:

```bash
python pipeline/main.py
```

Run the API:

```bash
npm run dev:api
```

Run the frontend:

```bash
npm run dev:web
```

Open `http://localhost:3000`.

## Docker

This setup uses your hosted Supabase project from the root `.env` file. Make sure `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set before starting the containers.

Build and run the API and frontend:

```bash
docker compose up --build
```

Open `http://localhost:3000`. The frontend calls the API at `http://localhost:4000`.

Run the ingestion pipeline as a one-off container:

```bash
docker compose run --rm pipeline
```

The API can also trigger ingestion through `POST /ingest/trigger`; its container includes the Python pipeline dependencies for that path.

## API Endpoints

- `GET /clusters`: list clusters with label, article count, and time range
- `GET /clusters/:id`: cluster detail with articles sorted chronologically
- `GET /timeline`: chart-ready timeline data
- `POST /ingest/trigger`: starts the Python pipeline as a subprocess
- `GET /ingest/status/:jobId`: returns ingest job status

## Clustering Approach

I used keyword-overlap grouping instead of TF-IDF. The goal was to keep the clustering understandable, easy to debug, and light enough to deploy without extra ML infrastructure.

For each article, the pipeline combines the headline, summary, and extracted body text. It lowercases the text, removes punctuation-like noise, drops common stop words, and keeps meaningful tokens. An article is assigned to the existing cluster with the highest token overlap if it shares at least `CLUSTER_MIN_SHARED_WORDS` meaningful words. The default threshold is `4` because lower values tended to group broad news subjects too aggressively, while higher values can miss the same story when outlets use different wording.

Cluster labels are generated from the most common meaningful words in the article headlines and summaries.

## Limitations

- Keyword overlap can miss stories that describe the same event with different vocabulary.
- It can overgroup broad, recurring topics such as elections, wars, or markets.
- The current pipeline rebuilds clusters from the latest 250 articles. That is fine for this assessment-sized system but would need incremental clustering or windowed archival logic for production scale.
- Ingest job status is stored in API memory. A production deployment should persist job records if multiple backend instances are used.

## Deployment Plan

- Supabase hosts Postgres and stores `articles`, `clusters`, and `cluster_articles`.
- Deploy the Express API to Render, Railway, or Fly.io with Python available in the runtime.
- Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PYTHON_COMMAND`, and `PIPELINE_ENTRYPOINT` on the backend host.
- Deploy the Next.js frontend to Vercel or Netlify.
- Set `NEXT_PUBLIC_API_BASE_URL` on the frontend host to the deployed API URL.

Live deployment requires platform credentials and a Supabase project, so the repository is prepared for deployment but does not include secrets.
