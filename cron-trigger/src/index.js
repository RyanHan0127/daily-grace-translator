/**
 * A clock for the Daily Grace workflow.
 *
 * GitHub Actions runs this job perfectly and schedules it terribly. Measured
 * over a week on this repository, every API-triggered dispatch started with
 * zero seconds of lag, four times out of four -- while the `schedule:` event
 * never once fired before 13:40 UTC and drifted as late as 19:45. The runs
 * were not queued and waiting, either: `createdAt` equalled `startedAt` on
 * every scheduled run, so GitHub was not running a backlog late, it was
 * discarding the morning slots and dispatching fresh hours afterwards.
 *
 * So the compute is fine and only the clock is broken. This replaces the
 * clock. One HTTPS POST at 09:40 UTC starts the run immediately, and the
 * devotional posts around 04:41 Eastern -- which is what the machine at home
 * was doing, without the machine at home.
 *
 * What this deliberately does not hold. The mailbox password, the model key
 * and the bot token stay in GitHub's secrets and never come here. The only
 * credential in this Worker is a fine-grained token scoped to Actions: write
 * on one repository, which cannot read those secrets, cannot read the
 * mailbox, and cannot edit the workflow. The worst a leak buys an attacker is
 * the power to make the bot post a devotional.
 */

const GITHUB_API = "https://api.github.com";
const ATTEMPTS = 3;

/** Ask GitHub to start the workflow. Returns a plain result, never throws. */
async function dispatch(env) {
  const url =
    `${GITHUB_API}/repos/${env.GITHUB_REPO}` +
    `/actions/workflows/${env.WORKFLOW_FILE}/dispatches`;
  const body = JSON.stringify({ ref: env.GIT_REF });

  let last = null;

  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.GITHUB_TOKEN}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          // GitHub rejects API calls with no User-Agent. A generic client
          // name is all it wants; nothing identifying belongs here.
          "User-Agent": "daily-grace-cron",
          "Content-Type": "application/json",
        },
        body,
      });

      if (res.status === 204) {
        console.log(
          `dispatched ${env.WORKFLOW_FILE} on ${env.GIT_REF} ` +
            `(attempt ${attempt})`
        );
        return { ok: true, attempt };
      }

      const detail = (await res.text()).slice(0, 300);
      last = `HTTP ${res.status} ${detail}`;

      // These are configuration faults, not weather: a dead or wrongly
      // scoped token, a renamed workflow, a branch that is gone. Retrying
      // the same call cannot fix any of them, so stop and leave one clear
      // line in the log instead of three identical ones.
      if ([401, 403, 404, 422].includes(res.status)) break;
    } catch (err) {
      last = String(err);
    }

    if (attempt < ATTEMPTS) {
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }

  console.error(`dispatch failed: ${last}`);
  return { ok: false, error: last };
}

export default {
  /**
   * Fired by the cron triggers in wrangler.toml. There are several, because
   * the devotional does not always arrive at the same minute and a dispatch
   * that lands before it has nothing to translate. Extra dispatches are
   * close to free: autotranslate.py checks the mailbox for a delivery marker
   * before it spends anything, so a second run on a morning that already
   * delivered exits in about twenty seconds having sent nothing.
   */
  async scheduled(event, env) {
    const result = await dispatch(env);
    if (!result.ok) {
      // Surfacing the failure makes it visible to `wrangler tail` and to
      // Workers' own invocation metrics, which is the only way anyone finds
      // out about a broken morning while nobody is home.
      throw new Error(`could not dispatch: ${result.error}`);
    }
  },

  /**
   * A status page, so "is my clock alive?" does not require a Cloudflare
   * login. It reports configuration and never triggers anything -- an open
   * endpoint that could fire the workflow would hand the internet a button.
   * To exercise the dispatch path, see the README: wrangler can invoke the
   * scheduled handler directly.
   */
  async fetch(request, env) {
    const lines = [
      "daily-grace cron trigger: alive",
      "",
      `repo     : ${env.GITHUB_REPO}`,
      `workflow : ${env.WORKFLOW_FILE}`,
      `ref      : ${env.GIT_REF}`,
      `token    : ${env.GITHUB_TOKEN ? "configured" : "MISSING"}`,
      "",
      "This endpoint reports status only. It does not dispatch.",
    ];
    return new Response(lines.join("\n") + "\n", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};
