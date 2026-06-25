"use client";

import { useEffect, useMemo, useState } from "react";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:4000";

function formatDate(value) {
  if (!value) return "Unknown";
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function timelinePosition(item, minTime, span) {
  const start = item.startTime ? new Date(item.startTime).getTime() : minTime;
  const end = item.endTime ? new Date(item.endTime).getTime() : start;
  const left = ((start - minTime) / span) * 100;
  const width = Math.max(4, ((Math.max(end, start + 60 * 60 * 1000) - start) / span) * 100);
  return { left: `${Math.min(96, Math.max(0, left))}%`, width: `${Math.min(100 - left, width)}%` };
}

export default function Home() {
  const [timeline, setTimeline] = useState([]);
  const [selectedSources, setSelectedSources] = useState(new Set());
  const [selectedCluster, setSelectedCluster] = useState(null);
  const [articles, setArticles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshStatus, setRefreshStatus] = useState("");
  const [error, setError] = useState("");

  async function loadTimeline() {
    setError("");
    const response = await fetch(`${API_BASE}/timeline`);
    if (!response.ok) throw new Error("Timeline request failed");
    const payload = await response.json();
    setTimeline(payload.timeline || []);
  }

  async function loadCluster(id) {
    const response = await fetch(`${API_BASE}/clusters/${id}`);
    if (!response.ok) throw new Error("Cluster request failed");
    const payload = await response.json();
    setSelectedCluster(payload.cluster);
    setArticles(payload.articles || []);
  }

  useEffect(() => {
    loadTimeline()
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  const sources = useMemo(() => {
    return [...new Set(timeline.flatMap((item) => item.sources || []))].sort();
  }, [timeline]);

  const visibleTimeline = useMemo(() => {
    if (selectedSources.size === 0) return timeline;
    return timeline.filter((item) => item.sources?.some((source) => selectedSources.has(source)));
  }, [timeline, selectedSources]);

  const visibleArticles = useMemo(() => {
    if (selectedSources.size === 0) return articles;
    return articles.filter((article) => selectedSources.has(article.source));
  }, [articles, selectedSources]);

  const bounds = useMemo(() => {
    const times = visibleTimeline.flatMap((item) => [item.startTime, item.endTime]).filter(Boolean).map((value) => new Date(value).getTime());
    if (!times.length) {
      const now = Date.now();
      return { min: now - 24 * 60 * 60 * 1000, max: now };
    }
    return { min: Math.min(...times), max: Math.max(...times) };
  }, [visibleTimeline]);

  const span = Math.max(1, bounds.max - bounds.min);

  function toggleSource(source) {
    setSelectedSources((current) => {
      const next = new Set(current);
      if (next.has(source)) next.delete(source);
      else next.add(source);
      return next;
    });
  }

  async function refreshData() {
    setRefreshStatus("Starting ingest...");
    setError("");
    try {
      const trigger = await fetch(`${API_BASE}/ingest/trigger`, { method: "POST" });
      if (!trigger.ok) throw new Error("Could not start ingest job");
      const { jobId } = await trigger.json();
      let done = false;
      while (!done) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        const statusResponse = await fetch(`${API_BASE}/ingest/status/${jobId}`);
        const job = await statusResponse.json();
        setRefreshStatus(`Ingest ${job.status}`);
        done = job.status === "completed" || job.status === "failed";
        if (job.status === "failed") throw new Error(job.error || "Ingest failed");
      }
      await loadTimeline();
      setRefreshStatus("Timeline updated");
    } catch (err) {
      setError(err.message);
      setRefreshStatus("");
    }
  }

  return (
    <main className="shell">
      <section className="hero">
        <div>
          <p className="eyebrow">Live RSS clustering</p>
          <h1>News Pulse</h1>
          <p className="lede">Topic clusters from public news feeds, plotted by when each story was active.</p>
        </div>
        <button className="refresh" onClick={refreshData}>Refresh data</button>
      </section>

      {refreshStatus && <div className="status">{refreshStatus}</div>}
      {error && <div className="error">{error}</div>}

      <section className="filters">
        <span>Sources</span>
        {sources.map((source) => (
          <button key={source} className={selectedSources.has(source) ? "chip active" : "chip"} onClick={() => toggleSource(source)}>
            {source}
          </button>
        ))}
      </section>

      <section className="board">
        <div className="timelineHeader">
          <span>{formatDate(bounds.min)}</span>
          <span>{formatDate(bounds.max)}</span>
        </div>
        <div className="axis" />
        {loading ? (
          <div className="empty">Loading timeline...</div>
        ) : visibleTimeline.length === 0 ? (
          <div className="empty">No clusters yet. Refresh data after configuring Supabase.</div>
        ) : (
          <div className="lanes">
            {visibleTimeline.map((item) => {
              const style = timelinePosition(item, bounds.min, span);
              return (
                <button
                  key={item.id}
                  className="clusterBar"
                  style={{ ...style, opacity: 0.55 + item.intensity * 0.45, minHeight: 42 + item.intensity * 24 }}
                  onClick={() => loadCluster(item.id).catch((err) => setError(err.message))}
                  title={`${item.label}: ${item.articleCount} articles`}
                >
                  <strong>{item.label}</strong>
                  <span>{item.articleCount} articles</span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <aside className="detail">
        <h2>{selectedCluster ? selectedCluster.label : "Select a cluster"}</h2>
        {!selectedCluster && <p>Click a timeline block to inspect articles, sources, and original links.</p>}
        {selectedCluster && articles.length > 0 && visibleArticles.length === 0 && (
          <p>No articles from the selected source in this cluster.</p>
        )}
        {visibleArticles.map((article) => (
          <article className="story" key={article.id}>
            <div className="meta">{article.source} · {formatDate(article.publishedAt)}</div>
            <a href={article.url} target="_blank" rel="noreferrer">{article.title}</a>
            {article.summary && <p>{article.summary}</p>}
          </article>
        ))}
      </aside>
    </main>
  );
}
