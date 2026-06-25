import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

dotenv.config({ path: path.resolve(process.cwd(), "../.env") });
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = Number(process.env.PORT || 4000);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
}

const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: false },
});

const jobs = new Map();

app.use(cors());
app.use(express.json());

function asyncHandler(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function normalizeCluster(row) {
  return {
    id: row.id,
    label: row.label,
    articleCount: row.article_count,
    startTime: row.start_time,
    endTime: row.end_time,
    updatedAt: row.updated_at,
  };
}

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/clusters", asyncHandler(async (_req, res) => {
  const { data, error } = await supabase
    .from("clusters")
    .select("id,label,article_count,start_time,end_time,updated_at")
    .order("start_time", { ascending: false, nullsFirst: false });

  if (error) throw error;
  res.json({ clusters: (data || []).map(normalizeCluster) });
}));

app.get("/clusters/:id", asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!uuidPattern.test(id)) {
    return res.status(400).json({ error: "Invalid cluster id" });
  }

  const { data: cluster, error: clusterError } = await supabase
    .from("clusters")
    .select("id,label,article_count,start_time,end_time,updated_at")
    .eq("id", id)
    .single();

  if (clusterError) {
    if (clusterError.code === "PGRST116") return res.status(404).json({ error: "Cluster not found" });
    throw clusterError;
  }

  const { data: mappings, error: mappingError } = await supabase
    .from("cluster_articles")
    .select("articles(id,source,title,summary,url,published_at)")
    .eq("cluster_id", id);

  if (mappingError) throw mappingError;

  const articles = (mappings || [])
    .map((item) => item.articles)
    .filter(Boolean)
    .sort((a, b) => new Date(a.published_at || 0) - new Date(b.published_at || 0))
    .map((article) => ({
      id: article.id,
      source: article.source,
      title: article.title,
      summary: article.summary,
      url: article.url,
      publishedAt: article.published_at,
    }));

  res.json({ cluster: normalizeCluster(cluster), articles });
}));

app.get("/timeline", asyncHandler(async (_req, res) => {
  const { data: clusters, error } = await supabase
    .from("clusters")
    .select("id,label,article_count,start_time,end_time,cluster_articles(articles(source))")
    .order("start_time", { ascending: true, nullsFirst: false });

  if (error) throw error;

  const maxCount = Math.max(1, ...(clusters || []).map((cluster) => cluster.article_count || 0));
  const timeline = (clusters || []).map((cluster) => {
    const sources = new Set();
    for (const mapping of cluster.cluster_articles || []) {
      if (mapping.articles?.source) sources.add(mapping.articles.source);
    }
    return {
      id: cluster.id,
      label: cluster.label,
      startTime: cluster.start_time,
      endTime: cluster.end_time || cluster.start_time,
      articleCount: cluster.article_count,
      intensity: Number(((cluster.article_count || 0) / maxCount).toFixed(2)),
      sources: [...sources].sort(),
    };
  });

  res.json({ timeline });
}));

app.post("/ingest/trigger", (_req, res) => {
  const jobId = randomUUID();
  const pythonCommand = process.env.PYTHON_COMMAND || "python";
  const entrypoint = process.env.PIPELINE_ENTRYPOINT || "../../pipeline/main.py";
  const scriptPath = path.resolve(__dirname, entrypoint);

  jobs.set(jobId, { id: jobId, status: "running", startedAt: new Date().toISOString(), finishedAt: null, error: null });

  const child = spawn(pythonCommand, [scriptPath], {
    cwd: path.resolve(__dirname, ".."),
    env: process.env,
    shell: process.platform === "win32",
  });

  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  child.on("error", (error) => {
    jobs.set(jobId, { ...jobs.get(jobId), status: "failed", finishedAt: new Date().toISOString(), error: error.message });
  });

  child.on("close", (code) => {
    jobs.set(jobId, {
      ...jobs.get(jobId),
      status: code === 0 ? "completed" : "failed",
      finishedAt: new Date().toISOString(),
      error: code === 0 ? null : stderr || `Pipeline exited with code ${code}`,
    });
  });

  res.status(202).json({ jobId, status: "running" });
});

app.get("/ingest/status/:jobId", (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: "Job not found" });
  res.json(job);
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "Internal server error", detail: process.env.NODE_ENV === "production" ? undefined : err.message });
});

app.listen(port, () => {
  console.log(`News Pulse API listening on ${port}`);
});
