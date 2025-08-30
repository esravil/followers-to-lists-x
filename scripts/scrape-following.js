(async () => {
  // --- helpers ---
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Use the Following timeline if present; fall back to the whole document.
  const getTimelineRoot = () =>
    document.querySelector('[aria-label="Timeline: Following"], [aria-label="Timeline: Followers"]') || document;

  // Extract one user from a UserCell
  function extractFromCell(cell) {
    // HANDLE: prefer a span that literally starts with @handle; fallback: parse profile link href
    let handle = "";
    const spans = Array.from(cell.querySelectorAll("span"));
    const handleSpan = spans.find((s) => {
      const t = (s.textContent || "").trim();
      return /^@[A-Za-z0-9_]{1,15}$/.test(t);
    });
    if (handleSpan) {
      handle = handleSpan.textContent.trim();
    } else {
      const link = Array.from(cell.querySelectorAll('a[href^="/"]')).find((a) =>
        /^\/[A-Za-z0-9_]{1,15}(?:$|[/?])/.test(a.getAttribute("href") || "")
      );
      if (link) {
        const m = link.getAttribute("href").match(/^\/([A-Za-z0-9_]{1,15})(?:$|[/?])/);
        if (m) handle = "@" + m[1];
      }
    }

    // DISPLAY NAME: the first text inside a profile link that is not the @handle
    let displayName = "";
    const nameCandidate = spans.find((s) => {
      const a = s.closest('a[href^="/"]');
      const text = (s.textContent || "").trim();
      return (
        a &&
        /^\/[A-Za-z0-9_]{1,15}(?:$|[/?])/.test(a.getAttribute("href") || "") &&
        text &&
        !text.startsWith("@")
      );
    });
    if (nameCandidate) displayName = nameCandidate.textContent.trim();

    // DESCRIPTION: last meaningful div[dir="auto"] text inside the cell (often the bio)
    let description = "";
    const autoDivs = Array.from(cell.querySelectorAll('div[dir="auto"]'))
      .map((d) => (d.textContent || "").trim())
      .filter((t) => t && !t.startsWith("@") && !/^Click to /.test(t) && t !== displayName && t !== handle);
    if (autoDivs.length) description = autoDivs[autoDivs.length - 1];

    return { displayName, handle, description };
  }

  // Gather users currently in DOM (virtualized list -> must collect as we scroll)
  const seen = new Map(); // key = lowercase handle
  function collectVisible() {
    const root = getTimelineRoot();
    const cells = root.querySelectorAll('[data-testid="UserCell"]');
    cells.forEach((cell) => {
      const u = extractFromCell(cell);
      if (u.handle) {
        const key = u.handle.toLowerCase();
        if (!seen.has(key)) seen.set(key, u);
      }
    });
  }

  // --- auto-scroll + collect ---
  console.log("Starting scrape… keep this tab focused.");
  let stagnantTicks = 0;
  let lastCount = 0;

  for (let i = 0; i < 400; i++) {
    collectVisible();
    // scroll a screenful to trigger more loads
    window.scrollBy(0, Math.max(window.innerHeight * 0.9, 600));
    await sleep(650);

    // end condition: not finding new users for a while
    if (seen.size === lastCount) {
      stagnantTicks++;
    } else {
      stagnantTicks = 0;
      lastCount = seen.size;
    }
    if (stagnantTicks >= 10) break; // ~6–7 seconds of no growth
  }

  // one last pass
  collectVisible();

  const users = Array.from(seen.values());

  // --- download as JSON file ---
  const blob = new Blob([JSON.stringify(users, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "following.json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);

  console.log(`Done. Exported ${users.length} users to following.json`, users); // outputs to donwload dir on machine
})();
