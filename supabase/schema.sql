create extension if not exists pgcrypto;

create table if not exists articles (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  title text not null,
  summary text,
  body text,
  url text not null unique,
  url_hash text not null unique,
  published_at timestamptz,
  fetched_at timestamptz not null default now()
);

create table if not exists clusters (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  article_count integer not null default 0,
  start_time timestamptz,
  end_time timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists cluster_articles (
  cluster_id uuid not null references clusters(id) on delete cascade,
  article_id uuid not null references articles(id) on delete cascade,
  primary key (cluster_id, article_id)
);

create index if not exists idx_articles_source on articles(source);
create index if not exists idx_articles_published_at on articles(published_at);
create index if not exists idx_clusters_time_range on clusters(start_time, end_time);
create index if not exists idx_cluster_articles_article on cluster_articles(article_id);
