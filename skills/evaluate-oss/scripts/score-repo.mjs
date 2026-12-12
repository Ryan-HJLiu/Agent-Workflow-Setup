#!/usr/bin/env node
/**
 * Evaluate GitHub open-source repositories using the 6-dimension OSS vetting framework
 * (combining Anthropic's Claude OSS / oss-scanner OpenSSF Criticality Score + community health signals).
 *
 * Usage:
 *   node score-repo.mjs owner/repo [owner2/repo2 ...] [--json]
 *
 * Auth:
 *   Automatically uses GITHUB_TOKEN / GH_TOKEN env var, else `gh auth token`, else unauthenticated.
 */

import { execFileSync } from "node:child_process";

const CRITICALITY_SIGNALS = {
  created_since: [1, 120],
  updated_since: [-1, 120],
  contributor_count: [2, 5000],
  org_count: [1, 10],
  commit_frequency: [1, 1000],
  recent_releases_count: [0.5, 26],
  closed_issues_count: [0.5, 5000],
  updated_issues_count: [0.5, 5000],
  comment_frequency: [1, 15],
  dependents_count: [2, 500000],
};

const NOW = new Date();
const YEAR_AGO = new Date(NOW.getTime() - 365 * 86400 * 1000);
const WINDOW_90D = new Date(NOW.getTime() - 90 * 86400 * 1000);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN.trim();
  try {
    return execFileSync("gh", ["auth", "token"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function parseRepoSlug(input) {
  const cleaned = input.trim().replace(/\.git$/, "").replace(/\/+$/, "");
  const m = cleaned.match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
  if (m) return `${m[1]}/${m[2]}`;
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleaned)) return cleaned;
  throw new Error(`Invalid repository format: ${input}`);
}

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

function monthsSince(dateStr) {
  const d = new Date(dateStr);
  return Math.max(0, Math.floor((NOW.getTime() - d.getTime()) / (30 * 86400 * 1000)));
}

function isBotLogin(login) {
  if (!login) return true;
  const l = login.toLowerCase();
  return (
    l.endsWith("[bot]") ||
    l.endsWith("-bot") ||
    l === "dependabot" ||
    l === "renovate" ||
    l === "github-actions" ||
    l === "copilot" ||
    l === "weblate"
  );
}

class GitHubClient {
  constructor(token) {
    this.token = token;
    this.rateLimited = false;
    this.baseHeaders = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "evaluate-oss-skill",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }

  async request(path, params = {}, extraHeaders = {}, attempt = 0) {
    const url = new URL(`https://api.github.com/${path.replace(/^\/+/, "")}`);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
    const res = await fetch(url, {
      headers: { ...this.baseHeaders, ...extraHeaders },
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }

    const isRateLimit =
      res.status === 429 ||
      (res.status === 403 &&
        (res.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(json?.message || "")));

    if (isRateLimit) {
      if (attempt < 1) {
        const retryAfter = Number(res.headers.get("retry-after") || 0);
        const waitMs = retryAfter > 0 && retryAfter <= 10 ? retryAfter * 1000 : 2500;
        await sleep(waitMs);
        return this.request(path, params, extraHeaders, attempt + 1);
      }
      this.rateLimited = true;
    }

    if (!res.ok) {
      const err = new Error(`GitHub API ${res.status} for ${path}: ${json?.message || text.slice(0, 120)}`);
      err.status = res.status;
      err.isRateLimit = isRateLimit;
      throw err;
    }
    return { data: json, link: res.headers.get("link") || "" };
  }

  async get(path, params = {}) {
    const { data } = await this.request(path, params);
    return data;
  }

  async count(path, params = {}) {
    try {
      const { data, link } = await this.request(path, { ...params, per_page: 1 });
      const last = link.match(/<[^>]*[?&]page=(\d+)[^>]*>;\s*rel="last"/);
      if (last) return Number(last[1]);
      return Array.isArray(data) ? data.length : 0;
    } catch (err) {
      if (err.status === 404 || err.status === 409 || err.status === 422) return 0;
      throw err;
    }
  }

  async searchTotal(kind, q, warnings) {
    try {
      const { data } = await this.request(`search/${kind}`, { q, per_page: 1 });
      return Number(data?.total_count || 0);
    } catch (err) {
      if (err.isRateLimit) {
        warnings.push(`GitHub search/${kind} rate-limited (partial metric may undercount)`);
        return null;
      }
      return 0;
    }
  }

  async graphql(query, variables = {}) {
    if (!this.token) return null;
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: { ...this.baseHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    const json = await res.json();
    if (!res.ok || json.errors) {
      throw new Error(`GraphQL error: ${JSON.stringify(json.errors || json).slice(0, 200)}`);
    }
    return json.data;
  }
}

function calcCriticalityScore(signals) {
  let numerator = 0;
  let weightSum = 0;
  for (const [name, [weight, threshold]] of Object.entries(CRITICALITY_SIGNALS)) {
    const val = Math.max(0, Number(signals[name] || 0));
    numerator += (weight * Math.log(1 + val)) / Math.log(1 + Math.max(val, threshold));
    weightSum += weight;
  }
  const raw = numerator / weightSum;
  return Number(Math.max(0, Math.min(1, raw)).toFixed(4));
}

function scoreTier(score) {
  if (score === null) return "N/A (Fork — 继承上游历史，需结合父仓与自身活跃度判断)";
  if (score >= 0.7) return "S-Tier (0.70+ 头部基建/极高知名度)";
  if (score >= 0.5) return "A-Tier (0.50-0.70 社区广泛认可)";
  if (score >= 0.4) return "B-Tier (0.40-0.50 达 Claude OSS 基线)";
  return "Watch (<0.40 需人工复核/敲问号)";
}

function summarizeOwnerRepos(ownerLogin, ownerType, repos) {
  const original = repos.filter((r) => !r.isFork && !r.fork);
  let active12m = 0;
  let archived = 0;
  let abandonedHighStar = 0;
  let openPrefixCount = 0;
  let openPrefixAbandoned = 0;

  for (const r of original) {
    const pushedAt = r.pushedAt || r.pushed_at;
    const stars = Number(r.stargazerCount ?? r.stargazers_count ?? 0);
    const isArchived = Boolean(r.isArchived ?? r.archived);
    const pushedMonths = pushedAt ? monthsSince(pushedAt) : 999;
    const isOpenPrefix = /^open[-_]?/i.test(r.name || "");

    if (isOpenPrefix) openPrefixCount++;
    if (isArchived) {
      archived++;
      if (isOpenPrefix) openPrefixAbandoned++;
    } else if (pushedMonths <= 12) {
      active12m++;
    } else if (stars >= 50) {
      abandonedHighStar++;
      if (isOpenPrefix) openPrefixAbandoned++;
    }
  }

  return {
    owner: ownerLogin,
    owner_type: ownerType,
    sampled_original_repos: original.length,
    active_12m: active12m,
    archived: archived,
    abandoned_high_star_repos: abandonedHighStar,
    open_prefix_repos: openPrefixCount,
    open_prefix_abandoned: openPrefixAbandoned,
  };
}

async function inspectOwnerHistoryFallback(gh, ownerLogin, ownerType) {
  const endpoint = ownerType === "Organization" ? `orgs/${ownerLogin}/repos` : `users/${ownerLogin}/repos`;
  try {
    const repos = await gh.get(endpoint, { per_page: 100, sort: "pushed", direction: "desc" });
    return summarizeOwnerRepos(ownerLogin, ownerType, repos);
  } catch {
    return null;
  }
}

async function inspectExternalPrContributors(gh, slug, ownerLogin, warnings) {
  const since = isoDate(YEAR_AGO);
  const query = `repo:${slug} is:pr is:merged merged:>=${since} -author:app/dependabot -author:app/renovate`;
  try {
    const first = await gh.request("search/issues", {
      q: query,
      per_page: 100,
      page: 1,
      sort: "updated",
      order: "desc",
    });
    const totalMergedPrs1y = Number(first.data.total_count || 0);
    const items = Array.isArray(first.data.items) ? [...first.data.items] : [];

    // Sample up to 3 pages (300 PRs) so active repos aren't undercounted
    const maxPages = Math.min(3, Math.ceil(totalMergedPrs1y / 100));
    if (maxPages > 1) {
      const extraPages = await Promise.all(
        Array.from({ length: maxPages - 1 }, (_, idx) =>
          gh
            .request("search/issues", {
              q: query,
              per_page: 100,
              page: idx + 2,
              sort: "updated",
              order: "desc",
            })
            .then((r) => (Array.isArray(r.data.items) ? r.data.items : []))
            .catch(() => [])
        )
      );
      for (const pageItems of extraPages) items.push(...pageItems);
    }

    const nonOwnerAuthors = new Set();
    const outsideOrgAuthors = new Set();
    const allAuthors = new Set();

    for (const pr of items) {
      const login = pr.user?.login;
      if (!login || isBotLogin(login)) continue;
      const lower = login.toLowerCase();
      allAuthors.add(lower);
      const assoc = (pr.author_association || "").toUpperCase();
      if (lower !== ownerLogin.toLowerCase() && assoc !== "OWNER") {
        nonOwnerAuthors.add(lower);
        if (assoc !== "MEMBER") {
          outsideOrgAuthors.add(lower);
        }
      }
    }

    return {
      merged_prs_1y: totalMergedPrs1y,
      sampled_prs: items.length,
      external_pr_contributors_1y: nonOwnerAuthors.size,
      outside_org_pr_contributors_1y: outsideOrgAuthors.size,
      total_pr_contributors_1y: allAuthors.size,
      truncated: totalMergedPrs1y > items.length,
    };
  } catch (err) {
    if (err.isRateLimit) {
      warnings.push("PR contributor search rate-limited");
    }
    return {
      merged_prs_1y: null,
      sampled_prs: 0,
      external_pr_contributors_1y: null,
      outside_org_pr_contributors_1y: null,
      total_pr_contributors_1y: null,
      truncated: false,
    };
  }
}

async function evaluateRepo(gh, slug) {
  const warnings = [];
  const meta = await gh.get(`repos/${slug}`);
  const [owner, name] = meta.full_name.split("/");

  // 1. Repository age (check first commit only when repo is <= 5000 commits to avoid slow deep paging on massive repos)
  let created = new Date(meta.created_at);
  const createdMonthsFromMeta = monthsSince(meta.created_at);
  if (createdMonthsFromMeta < 120) {
    const totalCommits = await gh.count(`repos/${meta.full_name}/commits`);
    if (totalCommits > 0 && totalCommits <= 5000) {
      try {
        const oldest = await gh.get(`repos/${meta.full_name}/commits`, { per_page: 1, page: totalCommits });
        const firstDate = oldest?.[0]?.commit?.author?.date;
        if (firstDate) {
          const parsed = new Date(firstDate);
          if (parsed < created) created = parsed;
        }
      } catch {
        // ignore deep pagination errors
      }
    }
  }

  // 2. Contributor count & top 15 contributors
  let contributorCount = 0;
  try {
    contributorCount = await gh.count(`repos/${meta.full_name}/contributors`, { anon: "true" });
  } catch (err) {
    contributorCount = err.status === 403 ? CRITICALITY_SIGNALS.contributor_count[1] : 0;
  }

  let topContributors = [];
  try {
    topContributors = await gh.get(`repos/${meta.full_name}/contributors`, { per_page: 15 });
  } catch {
    topContributors = [];
  }

  const orgs = new Set();
  const nodeIds = topContributors.map((p) => p.node_id).filter(Boolean);
  let recentReleases = 0;
  let totalReleaseDownloads = 0;
  let discussionsCount = null;
  let ownerHistory = null;

  // 3. Single GraphQL query for discussions, recent 50 releases + downloads, top-15 companies, and owner's top 100 original repos by stars
  if (gh.token) {
    try {
      const gql = await gh.graphql(
        `query($owner: String!, $name: String!, $ids: [ID!]!) {
          repository(owner: $owner, name: $name) {
            discussions { totalCount }
            releases(first: 50, orderBy: {field: CREATED_AT, direction: DESC}) {
              nodes {
                createdAt
                releaseAssets(first: 30) {
                  nodes { downloadCount }
                }
              }
            }
          }
          repositoryOwner(login: $owner) {
            repositories(first: 100, isFork: false, orderBy: {field: STARGAZERS, direction: DESC}) {
              nodes {
                name
                stargazerCount
                isArchived
                isFork
                pushedAt
              }
            }
          }
          nodes(ids: $ids) {
            ... on User { company }
          }
        }`,
        { owner, name, ids: nodeIds }
      );
      discussionsCount = gql?.repository?.discussions?.totalCount ?? null;
      const releases = gql?.repository?.releases?.nodes || [];
      for (const rel of releases) {
        if (new Date(rel.createdAt) > YEAR_AGO) recentReleases++;
        for (const asset of rel.releaseAssets?.nodes || []) {
          totalReleaseDownloads += Number(asset.downloadCount || 0);
        }
      }
      for (const node of gql?.nodes || []) {
        const company = node?.company;
        if (company) {
          const norm = company.toLowerCase().replace(/inc\.|llc|@|\s/g, "").replace(/,+$/, "");
          if (norm) orgs.add(norm);
        }
      }
      const ownerRepos = gql?.repositoryOwner?.repositories?.nodes;
      if (Array.isArray(ownerRepos)) {
        ownerHistory = summarizeOwnerRepos(owner, meta.owner?.type || "User", ownerRepos);
      }
    } catch {
      // Fall back to REST below
    }
  }

  if (!ownerHistory) {
    ownerHistory = await inspectOwnerHistoryFallback(gh, owner, meta.owner?.type || "User");
  }

  if (recentReleases === 0) {
    const tagCount = await gh.count(`repos/${meta.full_name}/tags`);
    const ageDays = Math.max(1, (NOW.getTime() - created.getTime()) / 86400000);
    if (tagCount > 0) recentReleases = Math.round((tagCount / ageDays) * 365);
  }

  // 4. Activity, issues, dependents, external PR contributors
  const windowDate = isoDate(WINDOW_90D);
  const [
    commits1y,
    updatedThreads90d,
    comments90d,
    closedIssues90d,
    updatedIssues90d,
    dependentsCount,
    extPrs,
  ] = await Promise.all([
    gh.count(`repos/${meta.full_name}/commits`, { since: YEAR_AGO.toISOString() }),
    gh.searchTotal("issues", `repo:${meta.full_name} updated:>=${windowDate}`, warnings),
    gh.count(`repos/${meta.full_name}/issues/comments`, { since: WINDOW_90D.toISOString() }),
    gh.searchTotal("issues", `repo:${meta.full_name} is:issue is:closed updated:>=${windowDate}`, warnings),
    gh.searchTotal("issues", `repo:${meta.full_name} is:issue updated:>=${windowDate}`, warnings),
    gh.searchTotal("commits", `"${meta.full_name}"`, warnings),
    inspectExternalPrContributors(gh, meta.full_name, owner, warnings),
  ]);

  const safeUpdatedThreads = updatedThreads90d ?? 0;
  const safeClosedIssues = closedIssues90d ?? 0;
  const safeUpdatedIssues = updatedIssues90d ?? 0;
  const safeDependents = dependentsCount ?? 0;

  const signals = {
    created_since: monthsSince(created.toISOString()),
    updated_since: monthsSince(meta.pushed_at),
    contributor_count: contributorCount,
    org_count: orgs.size,
    commit_frequency: Number((commits1y / 52).toFixed(1)),
    recent_releases_count: recentReleases,
    closed_issues_count: safeClosedIssues,
    updated_issues_count: safeUpdatedIssues,
    comment_frequency: safeUpdatedThreads > 0 ? Number((comments90d / safeUpdatedThreads).toFixed(1)) : 0,
    dependents_count: safeDependents,
  };

  const criticality = meta.fork ? null : calcCriticalityScore(signals);
  const forkRatio = meta.stargazers_count > 0 ? Number((meta.forks_count / meta.stargazers_count).toFixed(3)) : 0;

  // 5. Red flags & green flags
  const redFlags = [];
  const greenFlags = [];

  if (meta.archived) redFlags.push("Repository is ARCHIVED (已归档停更)");
  if (signals.updated_since >= 12) redFlags.push(`Stale: last push ${signals.updated_since} months ago (>12个月未更新)`);
  if (criticality !== null && criticality < 0.4) {
    redFlags.push(`OpenSSF Criticality Score ${criticality.toFixed(2)} < 0.40 (低于 Claude OSS 基线)`);
  }
  if (meta.stargazers_count >= 1000 && forkRatio < 0.03) {
    redFlags.push(`Low fork/star ratio (${(forkRatio * 100).toFixed(1)}%): 高星低 Fork，警惕营销收藏仓`);
  }
  if (meta.stargazers_count >= 1000 && updatedIssues90d !== null && updatedIssues90d < 5 && (discussionsCount ?? 0) < 5) {
    redFlags.push(`High stars (${meta.stargazers_count}) but quiet Issues/Discussions (近90天活跃Issue仅 ${updatedIssues90d})`);
  }
  if (
    extPrs.external_pr_contributors_1y !== null &&
    extPrs.external_pr_contributors_1y <= 2 &&
    meta.stargazers_count >= 500
  ) {
    if (extPrs.merged_prs_1y === 0 && contributorCount >= 10) {
      warnings.push("No merged GitHub PRs in 1Y (may use mailing-list/direct-push workflow; check total contributors)");
    } else {
      redFlags.push(`Solo island risk: 近1年非Owner合并PR贡献者仅 ${extPrs.external_pr_contributors_1y} 人`);
    }
  }
  if (signals.created_since <= 2 && signals.commit_frequency >= 50) {
    redFlags.push(`Rapid burst repo: 仓龄仅 ${signals.created_since} 月但周均 ${signals.commit_frequency} commits，警惕速成/AI堆砌仓`);
  }
  if (ownerHistory && ownerHistory.abandoned_high_star_repos >= 3) {
    redFlags.push(`Owner history warning: 作者/组织存在 ${ownerHistory.abandoned_high_star_repos} 个高星(≥50★)超过1年未更的疑似弃坑仓`);
  }
  if (ownerHistory && ownerHistory.open_prefix_abandoned >= 2) {
    redFlags.push(`OpenXXX pattern warning: 作者/组织存在 ${ownerHistory.open_prefix_abandoned} 个已停更/归档的 Open* 命名仓`);
  }

  if (criticality !== null && criticality >= 0.5) {
    greenFlags.push(`Strong OpenSSF Criticality Score: ${criticality.toFixed(2)}`);
  }
  if (extPrs.external_pr_contributors_1y !== null && extPrs.external_pr_contributors_1y >= 20) {
    greenFlags.push(`Meets Claude OSS contributor bar: 近1年外部合并PR贡献者 ${extPrs.external_pr_contributors_1y}${extPrs.truncated ? "+" : ""} 人 (≥20)`);
  } else if (extPrs.external_pr_contributors_1y !== null && extPrs.external_pr_contributors_1y >= 10) {
    greenFlags.push(`Healthy community: 近1年外部合并PR贡献者 ${extPrs.external_pr_contributors_1y}${extPrs.truncated ? "+" : ""} 人 (≥10)`);
  }
  if (signals.created_since >= 24 && signals.updated_since <= 3) {
    greenFlags.push(`Battle-tested & active: 运营 ${signals.created_since} 个月且近期持续维护`);
  }
  if (safeDependents >= 500 || totalReleaseDownloads >= 100000) {
    greenFlags.push(`Real-world adoption: 跨仓提及 ${safeDependents.toLocaleString()} / Release下载 ${totalReleaseDownloads.toLocaleString()}`);
  }

  return {
    repo: meta.full_name,
    url: meta.html_url,
    description: meta.description || "",
    license: meta.license?.spdx_id || "NONE",
    archived: meta.archived,
    is_fork: meta.fork,
    parent_repo: meta.parent?.full_name || null,
    stars: meta.stargazers_count,
    forks: meta.forks_count,
    fork_star_ratio: forkRatio,
    open_issues: meta.open_issues_count,
    discussions_count: discussionsCount,
    release_downloads_recent50: totalReleaseDownloads,
    dependency_graph_url: `https://github.com/${meta.full_name}/network/dependents`,
    openssf_criticality_score: criticality,
    openssf_tier: scoreTier(criticality),
    signals,
    external_prs_1y: extPrs,
    owner_history: ownerHistory,
    green_flags: greenFlags,
    red_flags: redFlags,
    warnings: [...new Set(warnings)],
  };
}

function formatMarkdown(results) {
  const lines = [];
  for (const r of results) {
    lines.push(`## ${r.repo}${r.is_fork ? ` (Fork of ${r.parent_repo})` : ""}`);
    lines.push(`- URL: ${r.url}`);
    lines.push(`- License: ${r.license} | Stars: ${r.stars.toLocaleString()} | Forks: ${r.forks.toLocaleString()} (${(r.fork_star_ratio * 100).toFixed(1)}%) | Open Issues: ${r.open_issues.toLocaleString()} | Discussions: ${r.discussions_count ?? "N/A"}`);
    lines.push(`- OpenSSF Criticality Score: **${r.openssf_criticality_score ?? "N/A"}** — ${r.openssf_tier}`);
    lines.push(`- 1Y Merged PR Contributors (non-owner): **${r.external_prs_1y.external_pr_contributors_1y ?? "N/A"}${r.external_prs_1y.truncated ? "+" : ""}** (outside-org: ${r.external_prs_1y.outside_org_pr_contributors_1y ?? "N/A"}, Merged PRs 1Y: ${r.external_prs_1y.merged_prs_1y ?? "N/A"}, Total Contributors: ${r.signals.contributor_count.toLocaleString()}, Top-15 Orgs: ${r.signals.org_count})`);
    lines.push(`- Longevity & Cadence: Age ${r.signals.created_since}m | Last push ${r.signals.updated_since}m ago | Commits/wk ${r.signals.commit_frequency} | Releases 1Y: ${r.signals.recent_releases_count}`);
    lines.push(`- Issue Health (90d): Updated ${r.signals.updated_issues_count} | Closed ${r.signals.closed_issues_count} | Comments/thread ${r.signals.comment_frequency}`);
    lines.push(`- Adoption: Commit mentions ${r.signals.dependents_count.toLocaleString()} | Recent 50 releases downloads ${r.release_downloads_recent50.toLocaleString()} | Dependents: ${r.dependency_graph_url}`);
    if (r.owner_history) {
      const o = r.owner_history;
      lines.push(`- Owner (${o.owner}, ${o.owner_type}): ${o.active_12m}/${o.sampled_original_repos} active(12m) | ${o.archived} archived | ${o.abandoned_high_star_repos} stale ≥50★ repos`);
    }
    if (r.green_flags.length) {
      lines.push(`- Green Flags: ${r.green_flags.join("; ")}`);
    }
    if (r.red_flags.length) {
      lines.push(`- Red Flags: ${r.red_flags.join("; ")}`);
    }
    if (r.warnings.length) {
      lines.push(`- Warnings: ${r.warnings.join("; ")}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

async function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const targets = args.filter((a) => !a.startsWith("--"));
  if (targets.length === 0) {
    console.error("Usage: node score-repo.mjs owner/repo [owner2/repo2 ...] [--json]");
    process.exit(1);
  }

  const token = getToken();
  const gh = new GitHubClient(token);
  const slugs = targets.map(parseRepoSlug);

  const results = [];
  for (const slug of slugs) {
    try {
      results.push(await evaluateRepo(gh, slug));
    } catch (err) {
      results.push({ repo: slug, error: err.message });
    }
  }

  if (asJson) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    console.log(formatMarkdown(results.filter((r) => !r.error)));
    for (const r of results.filter((x) => x.error)) {
      console.error(`ERROR [${r.repo}]: ${r.error}`);
    }
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
